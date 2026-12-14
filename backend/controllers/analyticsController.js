const ExcelJS = require("exceljs");
const { User, Membership, Attendance, Payment } = require("../models");
const { transactions } = require("./financeController");
const { rowDetails, statuses } = require("../services/financeService");
const { dayAt, dateKey, dayMs, activeAt } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { fail, search } = require("../utils/validation");

const formats = { daily: "%Y-%m-%d", weekly: "%G-W%V", monthly: "%Y-%m", yearly: "%Y" };
const limit = 5000;
const label = (date, format) => ({ $dateToString: { date, format, timezone } });
function period(query) {
  const today = dayAt();
  const from = dateKey(query.from ?? today.slice(0, 7) + "-01");
  const to = dateKey(query.to ?? today);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / dayMs) + 1;
  const grouping = query.grouping ?? "daily";
  if (days < 1 || days > 366 * 5 || !Object.hasOwn(formats, grouping)) fail(400, "Choose a valid reporting period of up to five years");
  return { from, to, grouping };
}
function localRange(field, from, to) {
  return [{ $match: { [field]: { $gte: new Date(Date.parse(from) - dayMs), $lt: new Date(Date.parse(to) + 2 * dayMs) } } },
    { $set: { reportDay: label("$" + field, formats.daily) } }, { $match: { reportDay: { $gte: from, $lte: to } } }];
}
async function analytics(query) {
  const dates = period(query);
  const { from, to, grouping } = dates;
  const format = formats[grouping];
  const now = new Date();
  const [revenue, newMembers, retention, attendance, plans] = await Promise.all([
    Payment.aggregate([...transactions({ from, to }, { revenue: true }).pipeline,
      { $group: { _id: label("$date", format), amountPaise: { $sum: "$amountPaise" } } }, { $sort: { _id: 1 } }]),
    User.aggregate([{ $match: { role: "user" } }, ...localRange("createdAt", from, to), { $count: "count" }]),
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
    Attendance.aggregate([{ $match: { attendanceDate: { $gte: from, $lte: to } } },
      { $group: { _id: label("$checkedInAt", format), count: { $sum: 1 } } }, { $sort: { _id: 1 } }]),
    Membership.aggregate([{ $match: activeAt(now) }, { $sort: { expiresAt: -1, _id: -1 } },
      { $group: { _id: "$userId", planId: { $first: "$planId" }, planName: { $first: "$planName" } } },
      { $lookup: { from: User.collection.name, localField: "_id", foreignField: "_id", as: "member" } },
      { $match: { "member.active": true } },
      { $group: { _id: "$planId", planName: { $first: "$planName" }, count: { $sum: 1 } } }, { $sort: { count: -1, planName: 1 } }]),
  ]);
  const cohort = retention[0] || { expired: 0, renewed: 0, mature: 0, retained: 0 };
  return {
    ...dates, timezone, totalRevenuePaise: revenue.reduce((sum, row) => sum + row.amountPaise, 0),
    activeMemberships: plans.reduce((sum, row) => sum + row.count, 0),
    newMembers: newMembers[0]?.count || 0,
    renewal: { renewed: cohort.renewed, eligible: cohort.expired },
    retention: { retained: cohort.retained, eligible: cohort.mature },
    revenueTrend: revenue, attendanceTrend: attendance, popularPlans: plans,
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
    const percent = (count, total) => total ? Math.round(1000 * count / total) / 10 : "";
    return { dates, headers: ["Metric", "Period or plan", "Value"], rows: [
      ["Total revenue (paise)", "", data.totalRevenuePaise],
      ["Active memberships", "", data.activeMemberships],
      ["New members", "", data.newMembers],
      ["On-time renewal rate (%)", "", percent(data.renewal.renewed, data.renewal.eligible)],
      ["30-day retention (%)", "", percent(data.retention.retained, data.retention.eligible)],
      ...data.revenueTrend.map((row) => ["Revenue (paise)", row._id, row.amountPaise]),
      ...data.attendanceTrend.map((row) => ["Check-ins", row._id, row.count]),
      ...data.popularPlans.map((row) => ["Active memberships by plan", row.planName, row.count]),
    ] };
  }
  const statusOptions = { members: ["active", "inactive"], memberships: ["current", "expired"],
    payments: statuses };
  if (query.status !== undefined && !Object.hasOwn(statusOptions, type)) fail(400, "This report does not support a status filter");
  if (query.status !== undefined && !statusOptions[type].includes(query.status)) fail(400, "Invalid report status");
  let model, pipeline, headers;
  if (type === "payments") {
    model = Payment;
    pipeline = [...transactions({ ...query, from, to }).pipeline, ...rowDetails];
    headers = ["reference", "memberName", "userId", "planName", "method", "status", "amountPaise", "date", "membershipId"];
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
