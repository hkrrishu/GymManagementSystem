const { publish } = require("./events");
const mongoose = require("mongoose");
const { createHash } = require("node:crypto");
const { CashAccount, FinanceEntry, Membership, MembershipPlan, Payment, User } = require("../models");
const lifecycle = require("./membershipService");
const notices = require("./notifications");
const cashfree = require("./cashfreeService");
const { fail, id, integer, text } = require("../utils/validation");
const { timestamp, dateKey } = require("../utils/dates");

function amount(value, min = 1) {
  return integer(value, "Amount in paise", min, 100000000);
}
function key(value) {
  if (typeof value !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(value)) fail(400, "Invalid operation reference");
  return value.toLowerCase();
}
function choice(value, options) {
  if (!options.includes(value)) fail(400, "Select an explicit refund decision");
  return value;
}
function snapshot(account, membership, ownerId, fields) {
  return {
    paymentId: account._id, membershipId: membership._id, userId: account.userId, ownerId,
    memberName: account.memberName, planName: account.planName, ...fields,
  };
}
async function once(operation, ownerId, data, userId, run) {
  const reference = key(data.key);
  const fingerprint = createHash("sha256").update(JSON.stringify([operation, data])).digest("hex");
  const prior = async (session) => {
    const entry = await FinanceEntry.findById(reference).select("+fingerprint").session(session || null);
    if (entry && (entry.fingerprint !== fingerprint || !entry.ownerId.equals(ownerId))) fail(409, "This operation reference is already in use");
    return entry;
  };
  try {
    const { entry, created } = await mongoose.connection.transaction(async (session) => {
      await lifecycle.lockMemberships(userId, session);
      const existing = await prior(session);
      return existing ? { entry: existing } : { entry: await run(session, { _id: reference, fingerprint }), created: true };
    });
    if (created) {
      const topics = ["finance"];
      if (operation === "purchase" || (entry.status === "paid" && entry.accessDecision === "revoke")) topics.push("membership");
      if (entry.status !== "pending") topics.push("notifications");
      publish(topics, userId);
    }
    return entry;
  } catch (error) {
    if (error.code !== 11000) throw error;
    const entry = await prior();
    if (!entry) throw error;
    return entry;
  }
}
async function purchase(ownerId, body) {
  const userId = id(body.userId);
  const planId = id(body.planId);
  const received = amount(body.amountPaise, 0);
  const date = timestamp(body.date);
  const dueAt = body.dueDate ? new Date(dateKey(body.dueDate) + "T12:00:00Z") : undefined;
  const note = text(body.note, "Payment notes", 500, true);
  return once("purchase", ownerId, body, userId, async (session, operation) => {
    const now = new Date();
    const member = await User.findOne({ _id: userId, role: "user", active: true }).session(session);
    if (!member) fail(404, "Active member not found");
    const plan = await MembershipPlan.findOne({ _id: planId, active: true }).session(session);
    if (!plan) fail(404, "Active plan not found");
    if (received > plan.pricePaise) fail(400, "Amount exceeds the plan price");
    if (await Payment.exists({ userId, checkoutOpen: true }).session(session)) fail(409, "Resolve the member’s open online checkout first");
    const { renewal } = await lifecycle.membershipPeriods(userId, now, session);
    if (!renewal.allowed) fail(409, "Membership renewal is not available yet");
    const account = new CashAccount({
      userId, planId, planName: plan.name, memberName: member.name, reference: "CASH-" + operation._id,
      amountPaise: plan.pricePaise, outstandingPaise: plan.pricePaise - received, receivedPaise: received,
      durationDays: plan.durationDays, benefits: plan.benefits, dueAt,
    });
    const membership = await lifecycle.activate(account, now, session);
    account.membershipId = membership._id;
    await account.save({ session });
    await notices.record(userId, "membership:" + membership.id, "membership",
      membership.purchaseType === "renewal" ? "Membership renewed" : "Membership activated", plan.name, session);
    if (received) await notices.record(userId, "collection:" + operation._id, "payment", "Cash payment recorded", plan.name, session);
    if (account.outstandingPaise) await notices.record(userId, "balance:" + operation._id, "dues", "Membership balance due", plan.name, session);
    return new FinanceEntry(snapshot(account, membership, ownerId, {
      ...operation, method: "cash", type: received ? "collection" : "grant", status: received ? "paid" : "unpaid",
      amountPaise: received, balanceAfter: account.outstandingPaise, date, note,
    })).save({ session });
  });
}
async function accountFor(accountId, session) {
  const account = await CashAccount.findById(id(accountId)).session(session || null) ||
    await Payment.findOne({ _id: accountId, status: "paid" }).session(session || null);
  if (!account) fail(404, "Membership purchase not found");
  return account;
}
async function collect(ownerId, accountId, body) {
  const account = await accountFor(accountId);
  const received = amount(body.amountPaise);
  const date = timestamp(body.date);
  const note = text(body.note, "Payment notes", 500, true);
  return once("collect:" + accountId, ownerId, body, account.userId, async (session, operation) => {
    const current = await accountFor(accountId, session);
    if (received > (current.outstandingPaise || 0)) fail(409, "Amount exceeds the outstanding balance");
    const membership = await Membership.findOne({ paymentId: current._id }).session(session);
    current.outstandingPaise -= received;
    if (current instanceof CashAccount) current.receivedPaise += received;
    await current.save({ session });
    await notices.record(current.userId, "collection:" + operation._id, "payment", "Cash payment recorded", current.planName, session);
    if (!current.outstandingPaise) await notices.record(current.userId, "balance:" + operation._id, "dues", "Membership balance settled", current.planName, session);
    return new FinanceEntry(snapshot(current, membership, ownerId, {
      ...operation, method: "cash", type: "collection", status: "paid", amountPaise: received,
      balanceAfter: current.outstandingPaise, date, note,
    })).save({ session });
  });
}
async function applyRefund(entry, account, session) {
  await notices.record(entry.userId, "refund:" + entry.id, "refund", "Refund completed", entry.planName, session);
  if (entry.chargeDecision === "due") await notices.record(entry.userId, "refund-balance:" + entry.id, "dues", "Membership balance reopened", entry.planName, session);
  if (entry.chargeDecision === "due") {
    account.outstandingPaise = (account.outstandingPaise || 0) + entry.amountPaise;
    await account.save({ session });
  }
  if (entry.accessDecision === "revoke") {
    await Membership.updateOne({ _id: entry.membershipId, revokedAt: null },
      { revokedAt: new Date(), revokedBy: entry.ownerId }, { session });
  }
}
async function refund(ownerId, accountId, body) {
  const account = await accountFor(accountId);
  const received = amount(body.amountPaise);
  const note = text(body.note, "Refund reason", 500);
  const chargeDecision = choice(body.chargeDecision, ["reduce", "due"]);
  const accessDecision = choice(body.accessDecision, ["keep", "revoke"]);
  const source = body.collectionId ? key(body.collectionId) : undefined;
  const method = source ? "cash" : "cashfree";
  if (!source && account instanceof CashAccount) fail(400, "Select an original cash collection");
  if (method === "cashfree") cashfree.ensureConfigured();
  const date = method === "cash" ? timestamp(body.date) : new Date();
  const entry = await once("refund:" + accountId, ownerId, body, account.userId, async (session, operation) => {
    const current = await accountFor(accountId, session);
    const membership = await Membership.findOne({ paymentId: current._id }).session(session);
    const collection = source ? await FinanceEntry.findOne({
      _id: source, paymentId: current._id, type: "collection", status: "paid", method: "cash",
    }).session(session) : null;
    if (source && !collection) fail(404, "Cash collection not found");
    if (collection && date < collection.date) fail(400, "Refund date cannot precede the collection");
    const prior = await FinanceEntry.find({
      paymentId: current._id, type: "refund", method, source: source || null, status: { $in: ["paid", "pending"] },
    }).session(session).select("amountPaise");
    if (prior.reduce((sum, row) => sum + row.amountPaise, received) > (collection?.amountPaise ?? current.amountPaise)) {
      fail(409, "Refund exceeds the remaining refundable amount");
    }
    const entry = new FinanceEntry(snapshot(current, membership, ownerId, {
      ...operation, type: "refund", status: source ? "paid" : "pending", method, amountPaise: received,
      date, note, chargeDecision, accessDecision, source,
    }));
    await entry.save({ session });
    if (source) await applyRefund(entry, current, session);
    return entry;
  });
  if (entry.method === "cashfree" && entry.status === "pending") {
    return reconcileRefund(entry._id, true);
  }
  return entry;
}
async function reconcileRefund(reference, submit = false) {
  const entry = await FinanceEntry.findOne({ _id: key(reference), type: "refund", method: "cashfree" });
  if (!entry) fail(404, "Online refund not found");
  if (entry.status !== "pending") return entry;
  const payment = await accountFor(entry.paymentId);
  const providerId = entry.id.replaceAll("-", "");
  let provider;
  try {
    provider = await cashfree.fetchRefund(payment.orderId, providerId);
  } catch (error) {
    if (error.response?.status !== 404) fail(502, "Cashfree refund verification is temporarily unavailable");
    if (!submit) return entry;
    try {
      await cashfree.createRefund(payment.orderId, { refund_id: providerId, refund_amount: entry.amountPaise / 100 }, entry.id);
      provider = await cashfree.fetchRefund(payment.orderId, providerId);
    } catch {
      // The provider may already have accepted the request. Keep the reservation.
      return entry;
    }
  }
  if (provider.refund_id !== providerId || provider.order_id !== payment.orderId ||
      provider.refund_currency !== "INR" || Math.round(provider.refund_amount * 100) !== entry.amountPaise) {
    fail(502, "Cashfree refund details do not match");
  }
  const success = provider.refund_status === "SUCCESS";
  const failed = ["FAILED", "CANCELLED", "REJECTED"].includes(provider.refund_status);
  const date = new Date(provider.processed_at);
  const { current, changed } = await mongoose.connection.transaction(async (session) => {
    await lifecycle.lockMemberships(entry.userId, session);
    const current = await FinanceEntry.findById(entry._id).session(session);
    if (current.status !== "pending") return { current };
    current.providerReference = provider.cf_refund_id == null ? undefined : String(provider.cf_refund_id);
    if (failed) current.status = "failed";
    if (success && provider.processed_at && Number.isFinite(+date)) {
      current.status = "paid";
      current.date = date;
      await applyRefund(current, await accountFor(payment._id, session), session);
    }
    await current.save({ session });
    return { current, changed: current.status !== "pending" };
  });
  if (changed) {
    const topics = ["finance"];
    if (current.status === "paid") {
      topics.push("notifications");
      if (current.accessDecision === "revoke") topics.push("membership");
    }
    publish(topics, current.userId);
  }
  return current;
}
module.exports = { purchase, collect, refund, reconcileRefund };
