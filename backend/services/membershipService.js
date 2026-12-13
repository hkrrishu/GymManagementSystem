const { Membership, User } = require("../models");
const { activeAt, dayMs, membershipStatus, renewalWindowMs } = require("../utils/dates");
const { paginated } = require("../utils/validation");

function renewalEligibility(current, upcoming, now) {
  if (upcoming) return { allowed: false, reason: "scheduled", opensAt: new Date(Math.max(+upcoming.startsAt, +upcoming.expiresAt - renewalWindowMs)) };
  if (!current) return { allowed: true, reason: "purchase" };
  const opensAt = new Date(Math.max(+current.startsAt, +current.expiresAt - renewalWindowMs));
  return { allowed: now >= opensAt, reason: "renewal", opensAt };
}

async function membershipPeriods(userId, now, session) {
  // A transaction's queries must run sequentially on its session.
  const current = await Membership.findOne({ userId, ...activeAt(now) }).sort({ expiresAt: -1 }).session(session || null).lean();
  const upcoming = await Membership.findOne({ userId, startsAt: { $gt: now }, revokedAt: null }).sort({ startsAt: 1 }).session(session || null).lean();
  return { current, upcoming, renewal: renewalEligibility(current, upcoming, now) };
}

function lockMemberships(userId, session) {
  return User.updateOne({ _id: userId }, { $inc: { membershipVersion: 1 } }, { session, timestamps: false });
}

async function activate(purchase, started, session) {
  const previous = await Membership.findOne({ userId: purchase.userId }).sort({ expiresAt: -1 }).session(session);
  const lastUsable = previous?.revokedAt ? await Membership.findOne({ userId: purchase.userId, revokedAt: null }).sort({ expiresAt: -1 }).session(session) : previous;
  const startsAt = new Date(Math.max(+started, lastUsable ? +lastUsable.expiresAt : +started));
  const membership = new Membership({
    userId: purchase.userId, planId: purchase.planId, paymentId: purchase._id,
    cashReference: purchase.reference, planName: purchase.planName,
    pricePaise: purchase.amountPaise, durationDays: purchase.durationDays, benefits: purchase.benefits,
    startsAt, expiresAt: new Date(+startsAt + purchase.durationDays * dayMs),
    purchaseType: previous ? "renewal" : "initial",
  });
  return membership.save({ session });
}

async function history(userId, query) {
  const now = new Date();
  const [result, first] = await Promise.all([
    paginated(Membership, { userId }, query, { startsAt: -1, _id: -1 }, { path: "paymentId", select: "paidAt orderId transactionId" }),
    Membership.findOne({ userId }).sort({ startsAt: 1, _id: 1 }).select("_id").lean(),
  ]);
  return { ...result, items: result.items.map((row) => ({
    ...row, benefits: row.benefits || [], status: membershipStatus(row, now),
    purchasedAt: row.paymentId?.paidAt || row.createdAt,
    purchaseType: row.purchaseType || (String(row._id) === String(first?._id) ? "initial" : "renewal"),
  })) };
}

module.exports = { renewalEligibility, membershipPeriods, lockMemberships, activate, history };
