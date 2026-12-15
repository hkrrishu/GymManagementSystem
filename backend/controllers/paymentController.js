const { publish } = require("../services/events");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { Membership, MembershipPlan, Payment, PersonalTraining, User } = require("../models");
const training = require("../services/trainingService");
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
    ...(payment.trainingId ? { trainingId: payment.trainingId, training: membership } : { membership }), timezone, serverNow: new Date(),
  };
}

async function completedPeriod(payment, session) {
  const collection = payment.trainingId ? PersonalTraining : Membership;
  return collection.findOne({ paymentId: payment._id }).session(session || null).lean();
}

async function completePayment(payment, paidAt, transactionId, session) {
  payment.set({ status: "paid", transactionId, paidAt, checkoutOpen: false, paymentSessionId: undefined });
  await payment.save({ session });
  const period = payment.trainingId ? await training.activate(payment, paidAt, session) : (await activate(payment, paidAt, session)).toObject();
  await notices.record(payment.userId, "payment:" + payment.id, "payment", "Payment confirmed", payment.planName, session);
  if (!payment.trainingId) await notices.record(payment.userId, "membership:" + period._id, "membership",
    period.purchaseType === "renewal" ? "Membership renewed" : "Membership activated", period.planName, session);
  return { payment, membership: period, activated: true };
}

async function announcePayment({ payment, membership }) {
  const type = payment.trainingId ? "training" : "membership";
  if (payment.trainingId) publish(["training"], null, { global: true });
  publish(["finance", "notifications", type], payment.userId);
  try {
    const user = await User.findById(payment.userId);
    const summary = payment.trainingId ? { ...membership, planName: membership.trainerName } : membership;
    if (user) await Promise.all([
      notices.deliverOnce("payment:" + payment.id, payment.trainingId ? "trainingPayment" : "payment", user, summary, payment),
      notices.deliverOnce(type + ":" + membership._id, payment.trainingId ? "trainingActive" :
        membership.purchaseType === "renewal" ? "renewal" : "activation", user, summary, payment),
    ]);
  } catch (error) { console.error("Payment email:", error.name); }
}

async function updateCheckout(payment, status, closed, extra = {}) {
  const update = (session) => Payment.findOneAndUpdate({
    _id: payment._id, checkoutOpen: true, status: { $ne: "paid" }, ...extra,
  }, { status, checkoutOpen: !closed, ...(closed && { $unset: { paymentSessionId: 1 } }) }, { returnDocument: "after", session });
  if (!closed || !payment.trainingId) return update();
  const result = await mongoose.connection.transaction(async (session) => {
    await lockMemberships(payment.userId, session);
    const updated = await update(session);
    if (updated) {
      await training.lockTrainer(payment.trainerId, session);
      await training.clearCheckout(updated, session);
    }
    return updated;
  });
  if (result) {
    publish(["training"], null, { global: true });
    publish(["finance"], payment.userId);
  }
  return result;
}

async function reconcile(payment) {
  if (payment.status === "paid" || (payment.trainingId && !payment.checkoutOpen)) {
    return orderSummary(payment, payment.status === "paid" ? await completedPeriod(payment) : undefined);
  }

  let order;
  try {
    order = await cashfree.fetchOrder(payment.orderId);
  } catch (error) {
    if (error.status !== 404 || payment.paymentSessionId || payment.checkoutExpiresAt > new Date()) throw error;
    const closed = await updateCheckout(payment, "cancelled", true, { paymentSessionId: { $exists: false } });
    if (closed) return orderSummary(closed);
    const latest = await Payment.findById(payment._id);
    return latest.status === "paid" ? reconcile(latest) : orderSummary(latest);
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
        return { payment: current, membership: await completedPeriod(current, session) };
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
  const unresolved = payment.trainingId && attempts.some((row) => !["FAILED", "USER_DROPPED", "CANCELLED", "VOID", "NOT_ATTEMPTED"].includes(row.payment_status));
  const closed = terminal && !pending && !awaitingConfirmation && !unresolved;
  const status = pending || awaitingConfirmation ? "pending" : failed ? "failed" : dropped || closed ? "cancelled" : "pending";
  const updated = await updateCheckout(payment, status, closed);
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
  const trainingId = body.trainingId === undefined ? undefined : validate.id(body.trainingId);
  const planId = trainingId ? undefined : validate.id(body.planId);
  const terms = trainingId ? training.terms : paymentTerms;
  if (body.acceptTerms !== true) validate.fail(400, "Acknowledge the payment terms to continue");
  if (method === "cashfree") cashfree.ensureConfigured();
  const openOrder = () => Payment.findOne({ userId: user._id, checkoutOpen: true }).select("+paymentSessionId");
  const open = await openOrder();
  if (open && open.method !== "cash" && open.checkoutExpiresAt <= new Date()) {
    const checked = await reconcile(open);
    if (checked.checkoutOpen) validate.fail(409, "Your previous checkout is still being verified");
  }

  return mongoose.connection.transaction(async (session) => {
    await lockMemberships(user._id, session);
    const now = new Date();
    await Payment.updateOne({ userId: user._id, trainingId: { $ne: null }, method: "cash", checkoutOpen: true, checkoutExpiresAt: { $lte: now } },
      { checkoutOpen: false, status: "cancelled" }, { session });
    const existing = await openOrder().session(session);
    if (existing) {
      const samePurchase = trainingId ? String(existing.trainingId) === String(trainingId) :
        !existing.trainingId && String(existing.planId) === String(planId);
      if (samePurchase && trainingId) await training.ensureGym(user._id, now, session);
      if (samePurchase && trainingId && existing.method === "cash" && method === "cash") return existing;
      if (existing.method === "cash") validate.fail(409, "You already have a cash payment awaiting approval.");
      if (method === "cash") validate.fail(409, "Your online checkout is still open. Complete it or wait for it to expire before requesting cash payment.");
      if (!samePurchase) validate.fail(409, "A checkout for " + existing.planName + " is open. Resume it or wait for it to expire.");
      if (!existing.termsAcceptedAt) {
        existing.set({ termsAcceptedAt: now, acceptedTerms: terms });
        await existing.save({ session });
      }
      return existing;
    }
    const common = { userId: user._id, memberName: user.name, orderId: randomUUID(), method, termsAcceptedAt: now, acceptedTerms: terms };
    if (trainingId) {
      await training.ensureGym(user._id, now, session);
      const booking = await PersonalTraining.findOne({ _id: trainingId, userId: user._id, status: "approved",
        reservedUntil: { $gt: now }, openPaymentId: null }).session(session);
      if (!booking) validate.fail(409, "An approved training reservation is required");
      await training.lockTrainer(booking.trainerId, session);
      const checkoutExpiresAt = method === "cash" ? booking.reservedUntil :
        new Date(Math.min(+booking.reservedUntil, +now + 30 * 60000));
      const payment = await new Payment({ ...common, trainingId, trainerId: booking.trainerId, checkoutExpiresAt,
        planName: booking.trainerName, durationDays: training.durationDays, amountPaise: booking.pricePaise }).save({ session });
      booking.set({ openPaymentId: payment._id, paymentMethod: method, paymentOrderId: payment.orderId });
      await booking.save({ session });
      return payment;
    }
    await ensureEligible(user._id, now, session);
    const plan = await MembershipPlan.findOne({ _id: planId, active: true }).session(session);
    if (!plan) validate.fail(404, "This membership plan is unavailable");
    return new Payment({
      ...common, planId: plan._id, planName: plan.name, durationDays: plan.durationDays,
      benefits: plan.benefits || [], amountPaise: plan.pricePaise,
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

  if (payment.trainingId) publish(["training"], payment.userId);
  res.status(201).json({ ...orderSummary(payment), paymentSessionId: payment.paymentSessionId, mode: cashfree.mode() });
};

exports.requestCash = async (req, res) => {
  const payment = await reservePurchase(req.user, req.body, "cash");
  publish(payment.trainingId ? ["finance", "training"] : ["finance"], payment.userId);
  res.status(201).json(orderSummary(payment));
};

exports.cancelCash = async (req, res) => {
  const result = await Payment.updateOne({ ...pendingCash, _id: validate.id(req.params.id), userId: req.user._id },
    { status: "cancelled", checkoutOpen: false });
  if (!result.modifiedCount) validate.fail(409, "This cash request is no longer pending");
  publish(["finance"], req.user._id);
  res.json({ status: "cancelled" });
};

async function reviewCash(req, res, approve, trainingPayment = false) {
  if (approve && req.body?.receivedInFull !== true) validate.fail(400, "Confirm you received the full cash payment");
  const filter = { ...pendingCash, _id: validate.id(req.params.id),
    ...(trainingPayment && { trainingId: { $ne: null }, checkoutExpiresAt: { $gt: new Date() } }),
  };
  const request = await Payment.findOne(filter).select("userId");
  if (!request) validate.fail(409, "This cash request is no longer pending");
  const result = await mongoose.connection.transaction(async (session) => {
    await lockMemberships(request.userId, session);
    const payment = await Payment.findOne(filter).session(session);
    if (!payment) validate.fail(409, "This cash request is no longer pending");
    const now = new Date();
    if (trainingPayment && payment.checkoutExpiresAt <= now) validate.fail(409, "This training payment reservation has expired");
    payment.set({ reviewedBy: req.user._id, reviewedAt: now });
    if (approve) {
      if (!await User.exists({ _id: payment.userId, role: "user", active: true }).session(session)) validate.fail(409, "The member's account is inactive");
      if (trainingPayment) await training.ensureGym(payment.userId, now, session);
      else await ensureEligible(payment.userId, now, session);
      return completePayment(payment, now, "CASH-" + payment.orderId, session);
    }
    payment.set({ status: "rejected", checkoutOpen: false });
    await payment.save({ session });
    if (trainingPayment) {
      await training.lockTrainer(payment.trainerId, session);
      await training.clearCheckout(payment, session);
    }
    await notices.record(payment.userId, "cash-rejected:" + payment.id, "payment", "Cash payment request rejected", payment.planName, session);
    return { payment };
  });
  if (approve) await announcePayment(result);
  else {
    publish(trainingPayment ? ["finance", "training", "notifications"] : ["finance", "notifications"], result.payment.userId);
    if (trainingPayment) {
      try {
        const user = await User.findById(result.payment.userId);
        if (user) await notices.deliverOnce("cash-rejected:" + result.payment.id, "trainingCashRejected", user);
      } catch (error) { console.error("Training email:", error.name); }
    }
  }
  res.json(orderSummary(result.payment, result.membership));
}

exports.approveCash = (req, res) => reviewCash(req, res, true);
exports.rejectCash = (req, res) => reviewCash(req, res, false);
exports.approveTrainingCash = (req, res) => reviewCash(req, res, true, true);
exports.rejectTrainingCash = (req, res) => reviewCash(req, res, false, true);

exports.refreshExpiredTraining = async (scope) => {
  const now = new Date();
  const filter = { ...scope, trainingId: { $ne: null }, checkoutOpen: true, checkoutExpiresAt: { $lte: now } };
  await Payment.updateMany({ ...filter, method: "cash" }, { checkoutOpen: false, status: "cancelled" });
  const online = { ...filter, method: "cashfree", $or: [{ reconcileAfter: null }, { reconcileAfter: { $lte: now } }] };
  const candidates = await Payment.find(online).sort({ checkoutExpiresAt: 1 }).limit(2).select("_id").lean();
  await Promise.all(candidates.map(async ({ _id }) => {
    const payment = await Payment.findOneAndUpdate({ ...online, _id }, { reconcileAfter: new Date(+now + 30000) },
      { returnDocument: "after", timestamps: false }).select("+paymentSessionId");
    if (payment) {
      try { await reconcile(payment); }
      catch (error) { if (error.status >= 500) console.error("Training checkout reconciliation:", error.status); }
    }
  }));
};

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
