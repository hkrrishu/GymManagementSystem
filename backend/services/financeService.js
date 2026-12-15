const { FinanceEntry, Membership, Payment, PersonalTraining, User } = require("../models");
const { paging } = require("../utils/validation");

const statuses = ["paid", "pending", "failed", "cancelled", "rejected"];
const pendingCash = { method: "cash", status: "pending", checkoutOpen: true, trainingId: null };
const paymentTerms = "Membership payments are non-refundable, except where required by law.";

function paymentRows({ payments = {}, entries = {}, adjustments = false, deduplicate = false } = {}) {
  const canonical = deduplicate ? [
    { $lookup: { from: Payment.collection.name, localField: "paymentId", foreignField: "_id", as: "canonical",
      pipeline: [{ $match: { status: "paid" } }, { $project: { method: { $ifNull: ["$method", "cashfree"] }, paidAt: 1, trainingId: 1, trainerId: 1 } }] } },
    { $set: { canonical: { $first: "$canonical" } } },
    // Older cash balance collections can reference an online payment and are distinct receipts.
    { $match: { $expr: { $or: [{ $ne: ["$type", "collection"] }, { $ne: [{ $type: "$canonical.paidAt" }, "date"] },
      { $ne: ["$method", { $ifNull: ["$canonical.method", null] }] }] } } },
  ] : [];
  return [
    { $match: payments },
    { $project: {
      planName: 1, userId: 1, memberName: 1, orderId: 1, transactionId: 1, status: 1,
      amountPaise: 1, createdAt: 1, paidAt: 1, checkoutOpen: 1, planId: 1, trainingId: 1, trainerId: 1,
      type: { $literal: "collection" },
      reference: { $ifNull: ["$transactionId", "$orderId"] },
      method: { $ifNull: ["$method", "cashfree"] }, date: { $ifNull: ["$paidAt", "$createdAt"] },
    } },
    { $unionWith: { coll: FinanceEntry.collection.name, pipeline: [
      { $match: { ...entries, status: "paid", type: adjustments ? { $in: ["collection", "refund"] } : "collection" } },
      ...canonical,
      { $project: {
        planName: 1, userId: 1, memberName: 1, paymentId: 1, membershipId: 1, method: 1, status: 1, type: 1,
        trainingId: "$canonical.trainingId", trainerId: "$canonical.trainerId",
        reference: "$_id", transactionId: "$_id", date: 1, paidAt: "$date", createdAt: "$date",
        amountPaise: { $cond: [{ $eq: ["$type", "refund"] }, { $multiply: ["$amountPaise", -1] }, "$amountPaise"] },
      } },
    ] } },
  ];
}

const rowDetails = [
  { $lookup: { from: User.collection.name, localField: "userId", foreignField: "_id", as: "member" } },
  { $set: { memberName: { $ifNull: ["$memberName", { $first: "$member.name" }] }, paymentId: { $ifNull: ["$paymentId", "$_id"] } } },
  { $lookup: { from: Membership.collection.name, localField: "paymentId", foreignField: "paymentId", as: "membership" } },
  { $lookup: { from: PersonalTraining.collection.name, localField: "paymentId", foreignField: "paymentId", as: "training" } },
  { $set: { membershipId: { $ifNull: ["$membershipId", { $first: "$membership._id" }] } } },
  { $set: { trainingSubscriptionId: { $first: "$training._id" } } },
  { $unset: ["member", "membership", "training"] },
];

const latest = { date: -1, _id: -1 };

async function paymentHistory(query, filter = {}, extra = []) {
  const { page, limit } = paging(query);
  const [result] = await Payment.aggregate([
    ...paymentRows({ payments: filter, entries: filter }),
    ...extra,
    { $facet: {
      items: [{ $sort: latest }, { $skip: (page - 1) * limit }, { $limit: limit }, ...rowDetails],
      total: [{ $count: "count" }],
    } },
  ]);
  return { items: result.items, total: result.total[0]?.count || 0, page, limit };
}

module.exports = { paymentRows, paymentHistory, rowDetails, latest, statuses, pendingCash, paymentTerms };
