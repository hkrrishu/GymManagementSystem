const receipt = require("../services/paymentReceipt");
const { FinanceEntry, Payment, Membership, PersonalTraining, User } = require("../models");
const { paymentRows, rowDetails, latest, statuses } = require("../services/financeService");
const { dayAt, dateKey, dayMs } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { fail, id, paging } = require("../utils/validation");

function transactions(query, { revenue = false, deduplicate = revenue } = {}) {
  const today = dayAt();
  const from = dateKey(query.from || today.slice(0, 7) + "-01");
  const to = dateKey(query.to || today);
  if (from > to) fail(400, "Start date must precede end date");
  if (query.status && !statuses.includes(query.status)) fail(400, "Invalid payment status");

  const near = { $gte: new Date(Date.parse(from) - dayMs), $lt: new Date(Date.parse(to) + 2 * dayMs) };
  const pipeline = [
    ...paymentRows({
      payments: { ...(revenue || query.status ? { status: revenue ? "paid" : query.status } : {}),
        ...(revenue ? { paidAt: near } : { $or: [{ paidAt: near },
          { paidAt: null, createdAt: near, ...(deduplicate && { status: { $ne: "paid" } }) }] }) },
      entries: { date: near }, adjustments: revenue, deduplicate,
    }),
    { $set: { day: { $dateToString: { date: "$date", format: "%Y-%m-%d", timezone } } } },
    { $match: { day: { $gte: from, $lte: to }, ...(query.status ? { status: query.status } : {}) } },
  ];
  return { from, to, pipeline };
}

exports.report = async (req, res) => {
  const { page, limit } = paging(req.query);
  const { pipeline, from, to } = transactions(req.query);
  const [result] = await Payment.aggregate([...pipeline, { $facet: {
    items: [{ $sort: latest }, { $skip: (page - 1) * limit }, { $limit: limit }, ...rowDetails],
    total: [{ $count: "count" }],
  } }]);
  res.json({ items: result.items, total: result.total[0]?.count || 0, from, to, page, limit, timezone });
};

function csv(value) {
  let normalized = String(value ?? "");
  if (/^(?:[\s\uFEFF]*[=+\-@]|[\t\r\n])/.test(normalized)) normalized = "'" + normalized;
  return '"' + normalized.replace(/"/g, '""') + '"';
}
exports.exportCsv = async (req, res, next) => {
  const { pipeline, from, to } = transactions(req.query);
  res.attachment("gympulse-payments-" + from + "-to-" + to + ".csv").type("text/csv");
  const cursor = Payment.aggregate([...pipeline, { $sort: latest }, ...rowDetails]).cursor();
  try {
    res.write("Reference,Member,Member ID,Service,Plan or trainer,Method,Amount INR,Status,Date UTC,Membership ID,Training ID\r\n");
    for await (const row of cursor) {
      if (res.destroyed) break;
      res.write([row.reference, row.memberName, row.userId, row.trainingId ? "Personal training" : "Membership", row.planName, row.method,
        (row.amountPaise / 100).toFixed(2), row.status, row.date.toISOString(), row.membershipId, row.trainingSubscriptionId].map(csv).join(",") + "\r\n");
    }
    res.end();
  } catch (error) { next(error); }
  finally { await cursor.close(); }
};

exports.receipt = async (req, res) => {
  let entry;
  if (/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(req.params.reference)) {
    entry = await FinanceEntry.findOne({ _id: req.params.reference, type: "collection", status: "paid" }).lean();
  } else {
    const payment = await Payment.findOne({ _id: id(req.params.reference), status: "paid" }).lean();
    if (payment) entry = { ...payment, paymentId: payment._id, date: payment.paidAt || payment.createdAt,
      reference: payment.transactionId || payment.orderId };
  }
  if (!entry || (req.user.role !== "admin" && !req.user._id.equals(entry.userId))) fail(404, "Receipt not found");
  const service = entry.trainingId ? PersonalTraining : Membership;
  const [subscription, member] = await Promise.all([service.findOne({ paymentId: entry.paymentId }), User.findById(entry.userId)]);
  if (!subscription) fail(404, "Receipt not found");
  const reference = entry.reference || entry._id;
  const memberName = entry.memberName || member?.name || "Member";
  res.attachment(receipt.filename(reference, memberName, entry.date)).type("application/pdf");
  receipt.render(res, entry, subscription, memberName, reference);
};

exports.transactions = transactions;
