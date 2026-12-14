const receipt = require("../services/paymentReceipt");
const { CashAccount, FinanceEntry, Payment, Membership, User } = require("../models");
const finance = require("../services/financeService");
const { dayAt, dateKey } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { fail, id, paginated, paging, search } = require("../utils/validation");

async function cashEmail(entry) {
  if (entry.type !== "collection") return;
  try {
    const [user, membership] = await Promise.all([User.findById(entry.userId), Membership.findById(entry.membershipId)]);
    if (user) await require("../services/notifications").deliverOnce("cash:" + entry.id, "payment", user, membership,
      { method: "cash", amountPaise: entry.amountPaise, transactionId: entry.id, balanceAfter: entry.balanceAfter });
  } catch (error) { console.error("Cash email:", error.name); }
}
exports.purchase = async (req, res) => {
  const entry = await finance.purchase(req.user._id, req.body);
  res.status(201).json(entry);
  await cashEmail(entry);
};
exports.collect = async (req, res) => {
  const entry = await finance.collect(req.user._id, req.params.id, req.body);
  res.status(201).json(entry);
  await cashEmail(entry);
};
exports.refund = async (req, res) => res.status(201).json(await finance.refund(req.user._id, req.params.id, req.body));
exports.verify = async (req, res) => res.json(await finance.reconcileRefund(req.params.reference, true));

async function dues(query, userId) {
  const base = { outstandingPaise: { $gt: 0 } };
  if (userId) base.userId = userId;
  if (query.q && !userId) {
    const pattern = search(query.q);
    base.userId = { $in: await User.find({ $or: [{ name: pattern }, { email: pattern }] }).distinct("_id") };
  }
  const today = new Date(dayAt() + "T00:00:00Z");
  if (query.due === "overdue") base.dueAt = { $lt: today };
  if (query.due === "undated") base.dueAt = null;
  const { page, limit } = paging(query);
  const [result] = await CashAccount.aggregate([
    { $match: base },
    { $set: { method: "cash" } },
    { $unionWith: { coll: Payment.collection.name, pipeline: [{ $match: { ...base, status: "paid" } }, { $set: { method: "cashfree" } }] } },
    { $facet: {
      items: [
        { $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
        { $lookup: { from: User.collection.name, localField: "userId", foreignField: "_id", as: "member" } },
        { $project: { memberName: { $ifNull: ["$memberName", { $first: "$member.name" }] }, userId: 1, planName: 1,
          amountPaise: 1, outstandingPaise: 1, dueAt: 1, method: 1, reference: 1, orderId: 1 } },
      ],
      totals: [{ $group: { _id: null, total: { $sum: 1 }, balance: { $sum: "$outstandingPaise" } } }],
    } },
  ]);
  return { items: result.items.map((row) => ({
    ...row, settlement: row.outstandingPaise >= row.amountPaise ? "unpaid" : "partial",
  })), page, limit, total: result.totals[0]?.total || 0, balance: result.totals[0]?.balance || 0 };
}
exports.dues = async (req, res) => res.json(await dues(req.query));
exports.memberDues = async (req, res) => res.json(await dues(req.query, req.user._id));
exports.memberEntries = async (req, res) =>
  res.json(await paginated(FinanceEntry, { userId: req.user._id }, req.query, { date: -1, _id: -1 }));
exports.accountEntries = async (req, res) =>
  res.json(await paginated(FinanceEntry, { paymentId: id(req.params.id) }, req.query, { date: -1, _id: -1 }));

const localDate = { $dateToString: { date: "$date", format: "%Y-%m-%d", timezone } };
function transactions(query) {
  const today = dayAt();
  const from = dateKey(query.from || today.slice(0, 7) + "-01");
  const to = dateKey(query.to || today);
  if (from > to) fail(400, "Start date must precede end date");
  for (const [value, choices] of [[query.method, ["cash", "cashfree"]], [query.status, ["paid", "pending", "failed", "cancelled", "unpaid"]]]) {
    if (value && !choices.includes(value)) fail(400, "Invalid finance filter");
  }
  // Include the full range of UTC offsets before applying the exact gym-local day filter.
  const near = { $gte: new Date(Date.parse(from) - 86400000), $lt: new Date(Date.parse(to) + 172800000) };
  const online = [
    { $match: { $or: [{ paidAt: near }, { paidAt: null, createdAt: near }] } },
    { $project: {
      _id: 1, reference: "$orderId", paymentId: "$_id", userId: 1, memberName: 1, planName: 1, status: 1,
      amountPaise: 1, date: { $ifNull: ["$paidAt", "$createdAt"] }, type: { $literal: "collection" }, method: { $literal: "cashfree" },
    } },
  ];
  return { from, to, pipeline: [
    { $match: { date: near } },
    { $project: { _id: 1, reference: "$_id", membershipId: 1, paymentId: 1, userId: 1, memberName: 1, planName: 1,
      date: 1, type: 1, method: 1, amountPaise: 1, status: 1, source: 1, providerReference: 1, ownerId: 1, note: 1, chargeDecision: 1, accessDecision: 1 } },
    { $unionWith: { coll: Payment.collection.name, pipeline: online } },
    { $set: { day: localDate } },
    { $match: { day: { $gte: from, $lte: to }, ...(query.method ? { method: query.method } : {}), ...(query.status ? { status: query.status } : {}) } },
  ] };
}
const rowDetails = [
  { $lookup: { from: User.collection.name, localField: "userId", foreignField: "_id", as: "member" } },
  { $lookup: { from: Membership.collection.name, localField: "paymentId", foreignField: "paymentId", as: "membership" } },
  { $set: { memberName: { $ifNull: ["$memberName", { $first: "$member.name" }] },
    membershipId: { $ifNull: ["$membershipId", { $first: "$membership._id" }] } } },
  { $unset: ["member", "membership"] },
];
exports.report = async (req, res) => {
  const { page, limit } = paging(req.query);
  const { pipeline, from, to } = transactions(req.query);
  const today = dayAt();
  const month = today.slice(0, 7) + "-01";
  const summary = transactions({ from: month, to: today }).pipeline;
  const [filtered, calendar, outstanding] = await Promise.all([
    FinanceEntry.aggregate([...pipeline, { $facet: {
      items: [{ $sort: { date: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit }, ...rowDetails],
      total: [{ $count: "count" }],
      days: [{ $match: { status: "paid" } }, { $group: { _id: { day: "$day", method: "$method", type: "$type" },
        amount: { $sum: "$amountPaise" }, count: { $sum: 1 } } }, { $sort: { "_id.day": 1 } }],
    } }]),
    FinanceEntry.aggregate([...summary, { $match: { status: "paid", type: "collection" } },
      { $group: { _id: "$day", gross: { $sum: "$amountPaise" } } }]),
    dues({ limit: 1 }),
  ]);
  res.json({ ...filtered[0], total: filtered[0].total[0]?.count || 0, from, to, page, limit,
    todayGross: calendar.find((row) => row._id === today)?.gross || 0,
    monthGross: calendar.reduce((sum, row) => sum + row.gross, 0), outstanding: outstanding.balance });
};

function csv(value) {
  let normalized = String(value ?? "");
  if (/^(?:[\s\uFEFF]*[=+\-@]|[\t\r\n])/.test(normalized)) normalized = "'" + normalized;
  return '"' + normalized.replace(/"/g, '""') + '"';
}
exports.exportCsv = async (req, res, next) => {
  const { pipeline, from, to } = transactions(req.query);
  res.attachment("gympulse-transactions-" + from + "-to-" + to + ".csv").type("text/csv");
  const cursor = FinanceEntry.aggregate([...pipeline, { $sort: { date: -1, _id: -1 } }, ...rowDetails]).cursor();
  try {
    res.write("Reference,Member,Member ID,Plan,Type,Method,Amount INR,Status,Date UTC,Membership ID\r\n");
    for await (const row of cursor) {
      if (res.destroyed) break;
      res.write([row.reference, row.memberName, row.userId, row.planName, row.type, row.method, (row.amountPaise / 100).toFixed(2),
        row.status, row.date.toISOString(), row.membershipId].map(csv).join(",") + "\r\n");
    }
    res.end();
  } catch (error) { next(error); }
  finally { await cursor.close(); }
};

exports.receipt = async (req, res) => {
  let entry;
  if (/^[a-z0-9-]{36}$/i.test(req.params.reference)) {
    entry = await FinanceEntry.findOne({ _id: req.params.reference, type: "collection", status: "paid" }).lean();
  } else {
    const payment = await Payment.findOne({ _id: id(req.params.reference), status: "paid" }).lean();
    if (payment) entry = { ...payment, paymentId: payment._id, method: "cashfree", date: payment.paidAt || payment.createdAt,
      reference: payment.transactionId || payment.orderId, balanceAfter: 0 };
  }
  if (!entry || (req.user.role !== "admin" && !req.user._id.equals(entry.userId))) fail(404, "Receipt not found");
  const [membership, member] = await Promise.all([Membership.findOne({ paymentId: entry.paymentId }), User.findById(entry.userId)]);
  if (!membership) fail(404, "Receipt not found");
  const reference = entry.reference || entry._id;
  const memberName = entry.memberName || member?.name || "Member";
  res.attachment(receipt.filename(reference, memberName, entry.date)).type("application/pdf");
  receipt.render(res, entry, membership, memberName, reference);
};

exports.transactions = transactions;
exports.rowDetails = rowDetails;
