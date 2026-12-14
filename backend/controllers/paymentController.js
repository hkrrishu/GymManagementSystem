const { publish } = require("../services/events");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { Membership, MembershipPlan, Payment, User } = require("../models");
const cashfree = require("../services/cashfreeService");
const notices = require("../services/notifications");
const { appUrl, timezone } = require("../utils/config");
const { membershipPeriods, lockMemberships, activate } = require("../services/membershipService");
const validate = require("../utils/validation");

function verifyOrder(order, payment) {
  if (order.order_id !== payment.orderId || order.order_currency !== payment.currency ||
      Math.round(Number(order.order_amount) * 100) !== payment.amountPaise) {
    validate.fail(409, "Cashfree order details do not match this purchase");
  }
}

function orderSummary(payment, membership) {
  return {
    orderId: payment.orderId, status: payment.status, checkoutOpen: payment.checkoutOpen,
    transactionId: payment.transactionId, amountPaise: payment.amountPaise, planName: payment.planName,
    membership, timezone, serverNow: new Date(),
  };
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
      current.set({ status: "paid", transactionId, paidAt, checkoutOpen: false, paymentSessionId: undefined });
      await current.save({ session });
      const membership = await activate(current, paidAt, session);
      await notices.record(current.userId, "payment:" + current.id, "payment", "Payment confirmed", current.planName, session);
      await notices.record(current.userId, "membership:" + membership.id, "membership",
        membership.purchaseType === "renewal" ? "Membership renewed" : "Membership activated", membership.planName, session);
      return { payment: current, membership: membership.toObject(), activated: true };
    });
    if (result.activated) {
      publish(["membership", "finance", "notifications"], payment.userId);
      const user = await User.findById(payment.userId);
      if (user) await Promise.all([
        notices.deliverOnce("payment:" + payment.id, "payment", user, result.membership, result.payment),
        notices.deliverOnce("membership:" + result.membership._id, result.membership.purchaseType === "renewal" ? "renewal" : "activation", user, result.membership, result.payment),
      ]).catch((error) => console.error("Cashfree email:", error.name));
    }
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

exports.createOrder = async (req, res) => {
  const user = req.user;
  const planId = validate.id(req.body.planId);
  cashfree.ensureConfigured();
  const now = new Date();
  const openOrder = () => Payment.findOne({ userId: user._id, checkoutOpen: true }).select("+paymentSessionId");
  let payment = await openOrder();
  if (payment && payment.checkoutExpiresAt <= now) {
    const checked = await reconcile(payment);
    if (checked.checkoutOpen) validate.fail(409, "Your previous checkout is still being verified");
    payment = null;
  }

  if (!payment) {
    payment = await mongoose.connection.transaction(async (session) => {
      await lockMemberships(user._id, session);
      const existing = await openOrder().session(session);
      if (existing) return existing;
      const { renewal } = await membershipPeriods(user._id, new Date(), session);
      if (!renewal.allowed) {
        validate.fail(409, renewal.reason === "scheduled"
          ? "You already have an upcoming membership."
          : "Renewal opens seven days before your current membership expires.");
      }
      const plan = await MembershipPlan.findOne({ _id: planId, active: true }).session(session);
      if (!plan) validate.fail(404, "This membership plan is unavailable");
      const record = new Payment({
        userId: user._id, planId: plan._id, planName: plan.name, durationDays: plan.durationDays,
        benefits: plan.benefits || [], amountPaise: plan.pricePaise, memberName: user.name, orderId: randomUUID(),
        checkoutExpiresAt: new Date(Date.now() + 30 * 60000),
      });
      await record.save({ session });
      return record;
    });
  }

  if (String(payment.planId) !== String(planId)) {
    validate.fail(409, "A checkout for " + payment.planName + " is open. Resume it or wait for it to expire.");
  }

  if (!payment.paymentSessionId) {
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

exports.status = async (req, res) => {
  const orderId = validate.text(req.params.orderId, "Order ID", 64);
  const payment = await Payment.findOne({ orderId, userId: req.user._id }).select("+paymentSessionId");
  if (!payment) validate.fail(404, "Payment order not found");
  res.json(await reconcile(payment));
};

exports.webhook = async (req, res) => {
  const event = cashfree.verifyWebhook(req.get("x-webhook-signature"), req.rawBody, req.get("x-webhook-timestamp"));
  const orderId = event?.data?.order?.order_id;
  if (typeof orderId !== "string" || orderId.length > 64) validate.fail(400, "Invalid webhook order");
  const payment = await Payment.findOne({ orderId }).select("+paymentSessionId");
  if (payment) await reconcile(payment);
  res.json({ received: true });
};
