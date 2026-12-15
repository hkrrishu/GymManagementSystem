const ExcelJS = require("exceljs");
const { User, Membership, Attendance, Payment } = require("../models");
const { transactions } = require("./financeController");
const { rowDetails, statuses } = require("../services/financeService");
const { dayAt, dateKey, shiftDay, dayMs, activeAt } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { fail, search } = require("../utils/validation");
const { calendar } = require("../services/attendanceProgress");

const formats = { daily: "%Y-%m-%d", weekly: "%G-W%V", monthly: "%Y-%m", yearly: "%Y" };
const limit = 5000;
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const label = (date, format) => ({ $dateToString: { date, format, timezone } });
function period(query) {
  const today = dayAt();
  const { range } = query;
  if (range !== undefined && !["7", "30", "90", "year"].includes(range)) fail(400, "Choose a valid date range");
  const from = dateKey(range && range !== "year" ? shiftDay(today, 1 - Number(range)) :
    range === "year" ? today.slice(0, 4) + "-01-01" : query.from ?? today.slice(0, 7) + "-01");
  const to = dateKey(range ? today : query.to ?? today);
  const days = Math.round((Date.parse(to) - Date.parse(from)) / dayMs) + 1;
  const grouping = query.grouping ?? "daily";
  if (days < 1 || days > 366 * 5 || !Object.hasOwn(formats, grouping)) fail(400, "Choose a valid reporting period of up to five years");
  return { from, to, grouping };
}
function localRange(field, from, to) {
  return [{ $match: { [field]: { $gte: new Date(Date.parse(from) - dayMs), $lt: new Date(Date.parse(to) + 2 * dayMs) } } },
    { $set: { reportDay: label("$" + field, formats.daily) } }, { $match: { reportDay: { $gte: from, $lte: to } } }];
}
function sixMonths(to) {
  const month = new Date(to.slice(0, 7) + "-01T00:00:00Z");
  month.setUTCMonth(month.getUTCMonth() - 5);
  return Array.from({ length: 6 }, () => {
    const key = month.toISOString().slice(0, 7);
    month.setUTCMonth(month.getUTCMonth() + 1);
    return key;
  });
}

async function analytics(query) {
  const dates = period(query);
  const { from, to, grouping } = dates;
  const format = formats[grouping];
  const now = new Date();
  if (to > dayAt(now)) fail(400, "Choose an end date no later than today");
  const days = (Date.parse(to) - Date.parse(from)) / dayMs + 1;
  const previousFrom = shiftDay(from, -days);
  const months = sixMonths(to);
  const chartFrom = months[0] + "-01";
  const [revenue, registrations, retention, attendance, plans, opening] = await Promise.all([
    Payment.aggregate([...transactions({ from: previousFrom < chartFrom ? previousFrom : chartFrom, to }, { revenue: true }).pipeline,
      { $facet: {
        trend: [{ $match: { day: { $gte: from } } }, { $group: { _id: label("$date", format), amountPaise: { $sum: "$amountPaise" } } }, { $sort: { _id: 1 } }],
        previous: [{ $match: { day: { $gte: previousFrom, $lt: from } } }, { $group: { _id: null, amountPaise: { $sum: "$amountPaise" } } }],
        monthly: [{ $match: { day: { $gte: chartFrom } } }, { $group: { _id: label("$date", formats.monthly), amountPaise: { $sum: "$amountPaise" } } }],
      } }]),
    User.aggregate([{ $match: { role: "user" } }, ...localRange("createdAt", from < chartFrom ? from : chartFrom, to),
      { $facet: {
        selected: [{ $match: { reportDay: { $gte: from } } }, { $count: "count" }],
        monthly: [{ $match: { reportDay: { $gte: chartFrom } } }, { $group: { _id: label("$createdAt", formats.monthly), count: { $sum: 1 } } }],
      } }]),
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
    Attendance.aggregate([
      { $match: { attendanceDate: { $gte: shiftDay(from, -2), $lte: shiftDay(to, 2) } } },
      { $set: { day: label("$checkedInAt", formats.daily), hour: { $hour: { date: "$checkedInAt", timezone } } } },
      { $match: { day: { $gte: from, $lte: to } } },
      { $group: { _id: { day: "$day", hour: "$hour" }, count: { $sum: 1 } } },
    ]),
    Membership.aggregate([{ $match: activeAt(now) }, { $sort: { expiresAt: -1, _id: -1 } },
      { $group: { _id: "$userId", planId: { $first: "$planId" }, planName: { $first: "$planName" } } },
      { $lookup: { from: User.collection.name, localField: "_id", foreignField: "_id", as: "member" } },
      { $match: { "member.active": true } },
      { $group: { _id: "$planId", planName: { $first: "$planName" }, count: { $sum: 1 } } }, { $sort: { count: -1, planName: 1 } }]),
    calendar(from, to),
  ]);
  const cohort = retention[0] || { expired: 0, renewed: 0, mature: 0, retained: 0 };
  const revenueTrend = revenue[0].trend;
  const totalRevenuePaise = revenueTrend.reduce((sum, row) => sum + row.amountPaise, 0);
  const previousRevenuePaise = revenue[0].previous[0]?.amountPaise || 0;
  const openingDays = new Set(opening);
  const attendanceHours = Array.from({ length: 7 }, () => Array(24).fill(0));
  let visitsOnOpeningDays = 0;
  for (const { _id: { day, hour }, count } of attendance) {
    const weekday = (new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7;
    attendanceHours[weekday][hour] += count;
    if (openingDays.has(day)) visitsOnOpeningDays += count;
  }
  return {
    ...dates, timezone, totalRevenuePaise, previousRevenuePaise,
    revenueGrowth: previousRevenuePaise > 0 ? 100 * (totalRevenuePaise - previousRevenuePaise) / previousRevenuePaise : null,
    activeMemberships: plans.reduce((sum, row) => sum + row.count, 0),
    newMembers: registrations[0].selected[0]?.count || 0,
    renewal: { renewed: cohort.renewed, eligible: cohort.expired },
    retention: { retained: cohort.retained, eligible: cohort.mature },
    averageDailyVisits: opening.length ? visitsOnOpeningDays / opening.length : null,
    revenueTrend, popularPlans: plans, attendanceHours, openingDays: opening.length,
    attendanceWeekdays: attendanceHours.map((hours) => hours.reduce((sum, count) => sum + count, 0)),
    monthlyRevenue: months.map((month) => ({ month, amountPaise: revenue[0].monthly.find((row) => row._id === month)?.amountPaise ?? 0 })),
    memberGrowth: months.map((month) => ({ month, count: registrations[0].monthly.find((row) => row._id === month)?.count ?? 0 })),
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
    const rounded = (value) => value == null ? "N/A" : Math.round(value * 10) / 10;
    return { dates, headers: ["Metric", "Period or plan", "Value"], rows: [
      ["Total revenue (paise)", "", data.totalRevenuePaise],
      ["Previous period revenue (paise)", "", data.previousRevenuePaise],
      ["Revenue growth (%)", "", rounded(data.revenueGrowth)],
      ["On-time renewal rate (%)", "", rounded(data.renewal.eligible ? 100 * data.renewal.renewed / data.renewal.eligible : null)],
      ["30-day retention (%)", "", rounded(data.retention.eligible ? 100 * data.retention.retained / data.retention.eligible : null)],
      ["Average daily visits", "", rounded(data.averageDailyVisits)],
      ...data.monthlyRevenue.map((row) => ["Monthly revenue (paise)", row.month, row.amountPaise]),
      ...data.memberGrowth.map((row) => ["New registrations by month", row.month, row.count]),
      ...data.popularPlans.map((row) => ["Active memberships by plan", row.planName, row.count]),
      ...data.attendanceWeekdays.map((count, day) => ["Check-ins by weekday", weekdays[day], count]),
      ...data.attendanceHours.flatMap((hours, day) => hours.map((count, hour) =>
        ["Check-ins by weekday and hour", weekdays[day] + " " + String(hour).padStart(2, "0") + ":00", count])),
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
    headers = ["reference", "memberName", "userId", "planName", "method", "status", "amountPaise", "date", "membershipId", "trainingId"];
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
