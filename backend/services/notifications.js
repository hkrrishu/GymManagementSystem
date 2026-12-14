const { Notification, EmailDelivery, GymOperation, Membership } = require("../models");
const { notify, configured } = require("./emailService");
const { dayAt, activeAt } = require("../utils/dates");

async function record(userId, reference, category, title, message = "", session, date = new Date()) {
  try {
    await Notification.updateOne({ _id: userId + ":" + reference },
      { $setOnInsert: { userId, category, title, message, date } }, { upsert: true, session });
  } catch (error) {
    if (session || error.code !== 11000) throw error;
  }
}

async function deliverOnce(reference, type, user, membership, payment) {
  if (!configured()) return false;
  try {
    await EmailDelivery.create({ _id: reference });
  } catch (error) {
    if (error.code === 11000) return false;
    throw error;
  }
  const sent = await notify(type, user, membership, payment);
  await EmailDelivery.updateOne({ _id: reference }, { state: sent ? "sent" : "failed" });
  return sent;
}

function publicFilter(kind, today = dayAt()) {
  return kind === "announcement" ? { kind, published: true, archived: false, starts: { $lte: today },
    $or: [{ ends: null }, { ends: { $gte: today } }] } :
    kind === "closure" ? { kind, ends: { $gte: today } } : { kind, archived: false };
}

async function syncGymNotices(userId) {
  const today = dayAt();
  const records = GymOperation.find({ $or: [publicFilter("announcement", today), publicFilter("closure", today)] }).cursor();
  for await (const row of records) {
    const date = row.kind === "announcement" ? new Date(row.starts + "T00:00:00Z") : row.createdAt;
    const detail = row.kind === "closure" ? row.starts + " to " + row.ends + (row.message ? " · " + row.message : "") : row.message;
    await record(userId, row.kind + ":" + row.id, row.kind, row.title, detail, undefined, date);
  }
}

async function syncExpiry(userId, now = new Date()) {
  if (await Membership.exists({ userId, ...activeAt(now) })) return;
  const last = await Membership.findOne({ userId, expiresAt: { $lte: now }, revokedAt: null }).sort({ expiresAt: -1 });
  if (last) await record(userId, "expired:" + last.id, "membership", "Membership expired", last.planName, undefined, last.expiresAt);
}

module.exports = { record, deliverOnce, syncGymNotices, syncExpiry, publicFilter };
