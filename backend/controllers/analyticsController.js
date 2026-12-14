const ExcelJS = require("exceljs");
const { User, Membership, Attendance, CashAccount, FinanceEntry, Payment } = require("../models");
const { transactions, rowDetails } = require("./financeController");
const { dayAt, dateKey, shiftDay, dayMs, activeAt } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { fail, search } = require("../utils/validation");

const formats = { daily: "%Y-%m-%d", weekly: "%G-W%V", monthly: "%Y-%m", yearly: "%Y" };
const limit = 5000;
const label = (date, format) => ({ $dateToString: { date, format, timezone } });
function period(query) {
  const today = dayAt();
  if (query.method !== undefined && !["cash", "cashfree"].includes(query.method)) fail(400, "Invalid payment method");
  const from = dateKey(query.from ?? today.slice(0, 7) + "-01");
  const to = dateKey(query.to ?? today);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / dayMs) + 1;
  const grouping = query.grouping ?? "daily";
  if (days < 1 || days > 366 * 5 || !Object.hasOwn(formats, grouping)) fail(400, "Choose a valid reporting period of up to five years");
  return { from, to, grouping, previousFrom: shiftDay(from, -days), previousTo: shiftDay(from, -1) };
}
function localRange(field, from, to) {
  return [{ $match: { [field]: { $gte: new Date(Date.parse(from) - dayMs), $lt: new Date(Date.parse(to) + 2 * dayMs) } } },
    { $set: { reportDay: label("$" + field, formats.daily) } }, { $match: { reportDay: { $gte: from, $lte: to } } }];
}
const successful = { $match: { status: "paid", type: { $in: ["collection", "refund"] } } };
const gross = { $sum: { $cond: [{ $eq: ["$type", "collection"] }, "$amountPaise", 0] } };
const refunds = { $sum: { $cond: [{ $eq: ["$type", "refund"] }, "$amountPaise", 0] } };
const cash = { $sum: { $cond: [{ $and: [{ $eq: ["$type", "collection"] }, { $eq: ["$method", "cash"] }] }, "$amountPaise", 0] } };
function totals(rows) {
  const row = rows[0] || { gross: 0, refunds: 0, cash: 0 };
  return { ...row, net: row.gross - row.refunds, cashfree: row.gross - row.cash };
}
async function analytics(query) {
  const dates = period(query);
  const { from, to, previousFrom, previousTo, grouping } = dates;
  const format = formats[grouping];
  const now = new Date();
  const today = dayAt(now);
  const idle = shiftDay(today, -30);
  const [financial, previous, balances, counts, members, retention, attendance, outreach] = await Promise.all([
    FinanceEntry.aggregate([...transactions({ ...query, from, to }).pipeline, successful, { $facet: {
      totals: [{ $group: { _id: null, gross, refunds, cash } }],
      trend: [{ $group: { _id: label("$date", format), gross, refunds, cash } }, { $sort: { _id: 1 } }],
      plans: [{ $match: { type: "collection" } }, { $group: { _id: "$planName", gross } }, { $sort: { gross: -1 } }, { $limit: 50 }],
    } }]),
    FinanceEntry.aggregate([...transactions({ ...query, from: previousFrom, to: previousTo }).pipeline, successful,
      { $group: { _id: null, gross, refunds, cash } }]),
    CashAccount.aggregate([{ $match: { outstandingPaise: { $gt: 0 } } }, { $project: { outstandingPaise: 1 } },
      { $unionWith: { coll: Payment.collection.name, pipeline: [{ $match: { status: "paid", outstandingPaise: { $gt: 0 } } }, { $project: { outstandingPaise: 1 } }] } },
      { $group: { _id: null, amount: { $sum: "$outstandingPaise" } } }]),
    User.aggregate([{ $match: { role: "user" } }, { $group: { _id: "$active", count: { $sum: 1 } } }]),
    User.aggregate([{ $match: { role: "user" } }, ...localRange("createdAt", from, to),
      { $group: { _id: label("$createdAt", format), count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Membership.aggregate([{ $match: { expiresAt: { $lte: now }, revokedAt: null } }, ...localRange("expiresAt", from, to),
      { $lookup: { from: Membership.collection.name, let: { member: "$userId", end: "$expiresAt", start: "$startsAt" }, as: "successor", pipeline: [
        { $match: { revokedAt: null, $expr: { $and: [{ $eq: ["$userId", "$$member"] }, { $gt: ["$startsAt", "$$start"] },
          { $lt: ["$startsAt", { $dateAdd: { startDate: "$$end", unit: "day", amount: 31 } }] }, { $lte: ["$startsAt", now] }] } } },
        { $sort: { startsAt: 1 } }, { $limit: 1 },
      ] } },
      { $set: { successor: { $first: "$successor" } } },
      { $group: { _id: null, expired: { $sum: 1 },
        renewed: { $sum: { $cond: [{ $lte: [{ $ifNull: ["$successor.startsAt", new Date("9999-01-01")] }, "$expiresAt"] }, 1, 0] } },
        mature: { $sum: { $cond: [{ $lte: ["$expiresAt", new Date(+now - 30 * dayMs)] }, 1, 0] } },
        retained: { $sum: { $cond: [{ $and: [{ $lte: ["$expiresAt", new Date(+now - 30 * dayMs)] },
          { $lte: [{ $ifNull: ["$successor.startsAt", new Date("9999-01-01")] }, { $dateAdd: { startDate: "$expiresAt", unit: "day", amount: 30 } }] }] }, 1, 0] } },
      } }]),
    Attendance.aggregate([{ $match: { attendanceDate: { $gte: from, $lte: to } } }, { $facet: {
      trend: [{ $group: { _id: label("$checkedInAt", format), count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
      hours: [{ $group: { _id: label("$checkedInAt", "%H"), count: { $sum: 1 } } }, { $sort: { _id: 1 } }],
    } }]),
    Membership.aggregate([{ $match: { revokedAt: null, startsAt: { $lte: now } } }, { $sort: { expiresAt: -1 } },
      { $group: { _id: "$userId", row: { $first: "$$ROOT" } } },
      { $facet: {
        status: [{ $group: { _id: { $gt: ["$row.expiresAt", now] }, count: { $sum: 1 } } }],
        popular: [{ $match: { "row.expiresAt": activeAt(now).expiresAt } }, { $group: { _id: "$row.planName", count: { $sum: 1 } } }, { $sort: { count: -1 } }, { $limit: 20 }],
        expiring: [{ $match: { "row.expiresAt": { $gt: now, $lte: new Date(+now + 7 * dayMs) } } }, { $sort: { "row.expiresAt": 1 } }, { $limit: 25 }],
        inactivity: [{ $match: { "row.expiresAt": activeAt(now).expiresAt } },
          { $lookup: { from: Attendance.collection.name, localField: "_id", foreignField: "userId", as: "visits",
            pipeline: [{ $sort: { attendanceDate: -1 } }, { $limit: 1 }, { $project: { attendanceDate: 1 } }] } },
          { $set: { lastVisit: { $first: "$visits.attendanceDate" } } },
          { $match: { $or: [{ lastVisit: { $lt: idle } }, { lastVisit: null, "row.startsAt": { $lt: new Date(+now - 30 * dayMs) } }] } },
          { $sort: { lastVisit: 1 } }, { $limit: 25 }],
      } }]),
  ]);
  const lists = outreach[0];
  const ids = [...lists.expiring, ...lists.inactivity].map((row) => row._id);
  const names = new Map((await User.find({ _id: { $in: ids } }).select("name").lean()).map((row) => [String(row._id), row.name]));
  const contacts = (rows) => rows.map(({ _id, row, lastVisit }) => ({ name: names.get(String(_id)) || "Member", plan: row.planName, expiry: row.expiresAt, lastVisit }));
  const cohort = retention[0] || { expired: 0, renewed: 0, mature: 0, retained: 0 };
  return {
    ...dates, timezone, finance: { ...totals(financial[0].totals), previous: totals(previous), outstanding: balances[0]?.amount || 0,
      trend: financial[0].trend.map((row) => totals([row])), plans: financial[0].plans },
    members: { registered: counts.reduce((n, row) => n + row.count, 0), inactiveAccounts: counts.find((row) => row._id === false)?.count || 0,
      active: lists.status.find((row) => row._id === true)?.count || 0, expired: lists.status.find((row) => row._id === false)?.count || 0,
      growth: members, eligibleExpiries: cohort.expired, renewed: cohort.renewed, mature: cohort.mature, retained: cohort.retained, popular: lists.popular, expiring: contacts(lists.expiring), inactivity: contacts(lists.inactivity) },
    attendance: attendance[0],
  };
}
exports.analytics = async (req, res) => res.json(await analytics(req.query));

const definitions = {
  members: [User, "createdAt", { role: "user" }, ["name", "email", "phone", "active", "createdAt"]],
  memberships: [Membership, "startsAt", {}, ["userId", "planName", "pricePaise", "startsAt", "expiresAt", "revokedAt", "purchaseType"]],
  attendance: [Attendance, "checkedInAt", {}, ["userId", "attendanceDate", "checkedInAt", "source"]],
};
async function report(type, query) {
  const dates = period(query);
  const { from, to } = dates;
  if (type === "analytics") {
    const data = await analytics(query);
    return { dates, headers: ["Series", "Period / metric", "Value", "Refunds paise", "Net paise"], rows: [
      ...["gross", "refunds", "net", "outstanding"].map((key) => ["Finance paise", key, data.finance[key]]),
      ...data.finance.trend.map((row) => ["Collections paise", row._id, row.gross, row.refunds, row.net]),
      ...data.members.growth.map((row) => ["New members", row._id, row.count]),
      ...data.attendance.trend.map((row) => ["Check-ins", row._id, row.count]),
      ...data.attendance.hours.map((row) => ["Check-ins by gym-local hour", row._id, row.count]),
      ...data.finance.plans.map((row) => ["Collections by plan (paise)", row._id, row.gross]),
      ...data.members.popular.map((row) => ["Active memberships by plan", row._id, row.count]),
      ...["gross", "refunds", "net"].map((key) => ["Prior period finance (paise)", key, data.finance.previous[key]]),
      ...["cash", "cashfree"].map((key) => ["Collections by payment method (paise)", key, data.finance[key]]),
      ...["registered", "active", "expired", "inactiveAccounts", "eligibleExpiries", "renewed", "mature", "retained"].map((key) => ["Membership", key, data.members[key]]),
    ] };
  }
  const statusOptions = { members: ["active", "inactive"], memberships: ["current", "expired"],
    payments: ["paid", "pending", "failed", "cancelled", "unpaid"] };
  if (query.status !== undefined && !Object.hasOwn(statusOptions, type)) fail(400, "This report does not support a status filter");
  if (query.status !== undefined && !statusOptions[type].includes(query.status)) fail(400, "Invalid report status");
  let model, pipeline, headers;
  if (type === "payments") {
    model = FinanceEntry;
    pipeline = [...transactions({ ...query, from, to }).pipeline, ...rowDetails];
    headers = ["reference", "memberName", "userId", "planName", "type", "method", "status", "amountPaise", "date", "membershipId"];
  } else if (type === "dues") {
    model = CashAccount;
    const filter = { outstandingPaise: { $gt: 0 } };
    const filterDates = localRange("createdAt", from, to);
    pipeline = [{ $match: filter }, ...filterDates, { $set: { method: "cash" } },
      { $unionWith: { coll: Payment.collection.name, pipeline: [{ $match: { ...filter, status: "paid" } }, ...filterDates, { $set: { method: "cashfree" } }] } }];
    if (query.method) pipeline.push({ $match: { method: query.method } });
    pipeline.push(...rowDetails);
    headers = ["userId", "memberName", "planName", "method", "amountPaise", "outstandingPaise", "dueAt"];
  } else {
    const definition = definitions[type];
    if (!definition || !Array.isArray(definition)) fail(400, "Unknown report type");
    const [collection, field, match, columns] = definition;
    model = collection;
    pipeline = [{ $match: match }, ...(type === "attendance" ? [{ $match: { attendanceDate: { $gte: from, $lte: to } } }] : localRange(field, from, to))];
    headers = columns;
  }
  if (query.q) {
    const regex = search(query.q);
    if (type === "members") pipeline.push({ $match: { $or: [{ name: regex }, { email: regex }] } });
    else {
      pipeline.push(
        { $lookup: { from: User.collection.name, localField: "userId", foreignField: "_id", as: "matchedMember",
          pipeline: [{ $match: { role: "user", $or: [{ name: regex }, { email: regex }] } }, { $project: { _id: 1 } }] } },
        { $match: { "matchedMember.0": { $exists: true } } },
      );
    }
  }
  if (type === "members" && ["active", "inactive"].includes(query.status)) pipeline.push({ $match: { active: query.status === "active" } });
  if (type === "memberships" && query.status === "current") pipeline.push({ $match: activeAt() });
  if (type === "memberships" && query.status === "expired") pipeline.push({ $match: { expiresAt: { $lte: new Date() } } });
  const results = await model.aggregate([...pipeline, { $sort: { _id: 1 } }, { $limit: limit + 1 },
    { $project: Object.fromEntries(headers.map((key) => [key, 1])) }]);
  if (results.length > limit) fail(413, "Narrow the reporting dates to export at most 5,000 rows");
  return { dates, headers, rows: results.map((row) => headers.map((key) => row[key])) };
}
function cell(value) {
  const text = value instanceof Date ? value.toISOString() : String(value ?? "");
  return typeof value === "number" ? value : /^(?:[\s\uFEFF]*[=+\-@]|[\t\r\n])/.test(text) ? "'" + text : text;
}
const csv = (value) => '"' + String(cell(value)).replace(/"/g, '""') + '"';
exports.export = async (req, res) => {
  const type = req.params.type;
  const kind = req.query.format || "csv";
  if (!["csv", "xlsx", "preview"].includes(kind)) fail(400, "Choose CSV, XLSX or preview");
  const { dates, headers, rows } = await report(type, req.query);
  if (kind === "preview") return res.json({ dates, headers, rows });
  const filename = "GymPulse_" + type + "_" + dates.from + "_to_" + dates.to + "." + kind;
  res.attachment(filename);
  if (kind === "csv") return res.type("text/csv").send([headers, ...rows].map((row) => row.map(csv).join(",")).join("\r\n"));
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet(type);
  sheet.addRow(headers).font = { bold: true };
  sheet.addRows(rows.map((row) => row.map(cell)));
  sheet.columns.forEach((column) => { column.width = 24; });
  res.type("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
  await workbook.xlsx.write(res);
  res.end();
};
