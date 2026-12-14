const { publish } = require("../services/events");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { Membership, MembershipPlan, Payment, User } = require("../models");
const cashfree = require("../services/cashfreeService");
const notices = require("../services/notifications");
const { appUrl, timezone } = require("../utils/config");
const { membershipPeriods, lockMemberships, activate } = require("../services/membershipService");
const validate = require("../utils/validation");
const { pendingCash, paymentTerms } = require("../services/financeService");

function verifyOrder(order, payment) {
  if (order.order_id !== payment.orderId || order.order_currency !== payment.currency ||
      Math.round(Number(order.order_amount) * 100) !== payment.amountPaise) {
    validate.fail(409, "Cashfree order details do not match this purchase");
  }
}

function orderSummary(payment, membership) {
  return {
    orderId: payment.orderId, status: payment.status, checkoutOpen: payment.checkoutOpen,
    _id: payment._id, method: payment.method || "cashfree", transactionId: payment.transactionId,
    amountPaise: payment.amountPaise, planName: payment.planName, createdAt: payment.createdAt,
    membership, timezone, serverNow: new Date(),
  };
}

async function completePayment(payment, paidAt, transactionId, session) {
  payment.set({ status: "paid", transactionId, paidAt, checkoutOpen: false, paymentSessionId: undefined });
  await payment.save({ session });
  const membership = await activate(payment, paidAt, session);
  await notices.record(payment.userId, "payment:" + payment.id, "payment", "Payment confirmed", payment.planName, session);
  await notices.record(payment.userId, "membership:" + membership.id, "membership",
    membership.purchaseType === "renewal" ? "Membership renewed" : "Membership activated", membership.planName, session);
  return { payment, membership: membership.toObject(), activated: true };
}

async function announcePayment({ payment, membership }) {
  publish(["membership", "finance", "notifications"], payment.userId);
  try {
    const user = await User.findById(payment.userId);
    if (user) await Promise.all([
      notices.deliverOnce("payment:" + payment.id, "payment", user, membership, payment),
      notices.deliverOnce("membership:" + membership._id, membership.purchaseType === "renewal" ? "renewal" : "activation", user, membership, payment),
    ]);
  } catch (error) { console.error("Payment email:", error.name); }
}

async function reconcile(payment) {
  if (payment.status === "paid") {
    return orderSummary(payment, await Membership.findOne({ paymentId: payment._id }).lean());
  }

  let order;
  try {
    order = await cashfree.fetchOrder(payment.orderId);
  } catch (error) {
    if (error.status !== 404 || payment.paymentSessionId || payment.checkoutExpiresAt > new Date()) throw error;
    await Payment.updateOne({ _id: payment._id, checkoutOpen: true, status: { $ne: "paid" }, paymentSessionId: { $exists: false } },
      { status: "cancelled", checkoutOpen: false });
    return orderSummary(await Payment.findById(payment._id).lean());
  }
  verifyOrder(order, payment);
  const attempts = await cashfree.fetchPayments(payment.orderId);
  if (order.order_status === "PAID") {
    const attempt = attempts.find((row) => row.payment_status === "SUCCESS" && row.cf_payment_id &&
      row.payment_currency === payment.currency && Math.round(Number(row.payment_amount) * 100) === payment.amountPaise);
    if (!attempt) validate.fail(502, "Cashfree has not returned a matching successful payment yet");
    const paidAt = new Date(attempt.payment_completion_time || attempt.payment_time);
    if (!Number.isFinite(+paidAt)) validate.fail(502, "Cashfree has not returned the payment time");
    const transactionId = String(attempt.cf_payment_id);
    const result = await mongoose.connection.transaction(async (session) => {
      await lockMemberships(payment.userId, session);
      const current = await Payment.findById(payment._id).select("+paymentSessionId").session(session);
      if (current.status === "paid") {
        return { payment: current, membership: await Membership.findOne({ paymentId: current._id }).session(session).lean() };
      }
      return completePayment(current, paidAt, transactionId, session);
    });
    if (result.activated) await announcePayment(result);
    return orderSummary(result.payment, result.membership);
  }

  const terminal = ["EXPIRED", "TERMINATED"].includes(order.order_status);
  const pending = attempts.some((row) => row.payment_status === "PENDING");
  const failed = attempts.some((row) => row.payment_status === "FAILED");
  const dropped = attempts.some((row) => row.payment_status === "USER_DROPPED");
  const awaitingConfirmation = attempts.some((row) => row.payment_status === "SUCCESS");
  const closed = terminal && !pending && !awaitingConfirmation;
  const status = pending || awaitingConfirmation ? "pending" : failed ? "failed" : dropped || closed ? "cancelled" : "pending";
  const updated = await Payment.findOneAndUpdate({ _id: payment._id, checkoutOpen: true, status: { $ne: "paid" } },
    { status, checkoutOpen: !closed, ...(closed ? { $unset: { paymentSessionId: 1 } } : {}) }, { returnDocument: "after" });
  if (updated) return orderSummary(updated);
  const latest = await Payment.findById(payment._id);
  return latest.status === "paid" ? reconcile(latest) : orderSummary(latest);
}

async function ensureEligible(userId, now, session) {
  const { renewal } = await membershipPeriods(userId, now, session);
  if (!renewal.allowed) validate.fail(409, renewal.reason === "scheduled"
    ? "You already have an upcoming membership."
    : "Renewal opens seven days before your current membership expires.");
}

async function reservePurchase(user, body = {}, method) {
  const planId = validate.id(body.planId);
  if (body.acceptTerms !== true) validate.fail(400, "Acknowledge the membership payment terms to continue");
  if (method === "cashfree") cashfree.ensureConfigured();
  const openOrder = () => Payment.findOne({ userId: user._id, checkoutOpen: true }).select("+paymentSessionId");
  const open = await openOrder();
  if (open && open.method !== "cash" && open.checkoutExpiresAt <= new Date()) {
    const checked = await reconcile(open);
    if (checked.checkoutOpen) validate.fail(409, "Your previous checkout is still being verified");
  }

  return mongoose.connection.transaction(async (session) => {
    await lockMemberships(user._id, session);
    const existing = await openOrder().session(session);
    const now = new Date();
    if (existing) {
      if (existing.method === "cash") validate.fail(409, "You already have a cash request awaiting approval. View it or cancel it in Memberships.");
      if (method === "cash") validate.fail(409, "Your online checkout is still open. Complete it or wait for it to expire before requesting cash payment.");
      if (String(existing.planId) !== String(planId)) validate.fail(409, "A checkout for " + existing.planName + " is open. Resume it or wait for it to expire.");
      if (!existing.termsAcceptedAt) {
        existing.set({ termsAcceptedAt: now, acceptedTerms: paymentTerms });
        await existing.save({ session });
      }
      return existing;
    }
    await ensureEligible(user._id, now, session);
    const plan = await MembershipPlan.findOne({ _id: planId, active: true }).session(session);
    if (!plan) validate.fail(404, "This membership plan is unavailable");
    return new Payment({
      userId: user._id, planId: plan._id, planName: plan.name, durationDays: plan.durationDays,
      benefits: plan.benefits || [], amountPaise: plan.pricePaise, memberName: user.name, orderId: randomUUID(),
      method, termsAcceptedAt: now, acceptedTerms: paymentTerms,
      ...(method === "cashfree" && { checkoutExpiresAt: new Date(+now + 30 * 60000) }),
    }).save({ session });
  });
}

exports.createOrder = async (req, res) => {
  const user = req.user;
  let payment = await reservePurchase(user, req.body, "cashfree");

  if (!payment.paymentSessionId) {
    if (payment.checkoutExpiresAt <= new Date()) validate.fail(409, "Checkout has expired. Try again to open a new checkout.");
    const order = await cashfree.createOrder({
      order_id: payment.orderId,
      order_amount: payment.amountPaise / 100,
      order_currency: payment.currency,
      order_expiry_time: payment.checkoutExpiresAt.toISOString(),
      customer_details: {
        customer_id: user.id, customer_name: user.name, customer_email: user.email, customer_phone: user.phone,
      },
      order_meta: { return_url: appUrl + "/payment-success.html?order_id={order_id}" },
    });
    verifyOrder(order, payment);
    if (!order.payment_session_id || order.order_status !== "ACTIVE") validate.fail(409, "Checkout is no longer open. Check the payment status in your profile.");
    const updated = await Payment.findOneAndUpdate({ _id: payment._id, checkoutOpen: true },
      { paymentSessionId: order.payment_session_id }, { returnDocument: "after" }).select("+paymentSessionId");
    if (!updated) validate.fail(409, "Checkout has closed. Check your payment history.");
    payment = updated;
  }

  res.status(201).json({ ...orderSummary(payment), paymentSessionId: payment.paymentSessionId, mode: cashfree.mode() });
};

exports.requestCash = async (req, res) => {
  const payment = await reservePurchase(req.user, req.body, "cash");
  publish(["finance"], payment.userId);
  res.status(201).json(orderSummary(payment));
};

exports.cancelCash = async (req, res) => {
  const result = await Payment.updateOne({ ...pendingCash, _id: validate.id(req.params.id), userId: req.user._id },
    { status: "cancelled", checkoutOpen: false });
  if (!result.modifiedCount) validate.fail(409, "This cash request is no longer pending");
  publish(["finance"], req.user._id);
  res.json({ status: "cancelled" });
};

exports.pendingCash = async (req, res) => res.json(await validate.paginated(Payment, pendingCash, req.query,
  { createdAt: 1, _id: 1 }, { path: "userId", select: "name active" }));

async function reviewCash(req, res, approve) {
  if (approve && req.body?.receivedInFull !== true) validate.fail(400, "Confirm you received the full cash payment");
  const filter = { ...pendingCash, _id: validate.id(req.params.id) };
  const request = await Payment.findOne(filter).select("userId");
  if (!request) validate.fail(409, "This cash request is no longer pending");
  const result = await mongoose.connection.transaction(async (session) => {
    await lockMemberships(request.userId, session);
    const payment = await Payment.findOne(filter).session(session);
    if (!payment) validate.fail(409, "This cash request is no longer pending");
    const now = new Date();
    payment.set({ reviewedBy: req.user._id, reviewedAt: now });
    if (approve) {
      if (!await User.exists({ _id: payment.userId, role: "user", active: true }).session(session)) validate.fail(409, "The member's account is inactive");
      await ensureEligible(payment.userId, now, session);
      return completePayment(payment, now, "CASH-" + payment.orderId, session);
    }
    payment.set({ status: "rejected", checkoutOpen: false });
    await payment.save({ session });
    await notices.record(payment.userId, "cash-rejected:" + payment.id, "payment", "Cash payment request rejected", payment.planName, session);
    return { payment };
  });
  if (approve) await announcePayment(result);
  else publish(["finance", "notifications"], result.payment.userId);
  res.json(orderSummary(result.payment, result.membership));
}

exports.approveCash = (req, res) => reviewCash(req, res, true);
exports.rejectCash = (req, res) => reviewCash(req, res, false);

exports.status = async (req, res) => {
  const orderId = validate.text(req.params.orderId, "Order ID", 64);
  const payment = await Payment.findOne({ orderId, userId: req.user._id, method: { $ne: "cash" } }).select("+paymentSessionId");
  if (!payment) validate.fail(404, "Payment order not found");
  res.json(await reconcile(payment));
};

exports.webhook = async (req, res) => {
  const event = cashfree.verifyWebhook(req.get("x-webhook-signature"), req.rawBody, req.get("x-webhook-timestamp"));
  const orderId = event?.data?.order?.order_id;
  if (typeof orderId !== "string" || orderId.length > 64) validate.fail(400, "Invalid webhook order");
  const payment = await Payment.findOne({ orderId, method: { $ne: "cash" } }).select("+paymentSessionId");
  if (payment) await reconcile(payment);
  res.json({ received: true });
};
