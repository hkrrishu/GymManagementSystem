const ExcelJS = require("exceljs");
const { User, Membership, Attendance, Payment, Trainer, PersonalTraining } = require("../models");
const { transactions } = require("./financeController");
const { rowDetails, statuses } = require("../services/financeService");
const { dayAt, dateKey, shiftDay, dayMs, activeAt } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { fail, search } = require("../utils/validation");
const { gymSchedule, withinHours } = require("../services/trainingService");

const formats = { daily: "%Y-%m-%d", weekly: "%G-W%V", monthly: "%Y-%m", yearly: "%Y" };
const limit = 5000;
const weekdays = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const label = (date, format) => ({ $dateToString: { date, format, timezone } });
function period(query, analytics = false) {
  const today = dayAt();
  const { range } = query;
  if (range !== undefined && !["7", "30", "90", "year"].includes(range)) fail(400, "Choose a valid date range");
  const from = dateKey(range && range !== "year" ? shiftDay(today, 1 - Number(range)) :
    range === "year" ? today.slice(0, 4) + "-01-01" : query.from ?? (analytics ? shiftDay(today, -29) : today.slice(0, 7) + "-01"));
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
const midnight = (day) => ({ $dateFromString: { dateString: day, format: "%Y-%m-%d", timezone } });

function monthsInPeriod(from, to) {
  const month = new Date(from.slice(0, 7) + "-01T00:00:00Z");
  const last = to.slice(0, 7);
  const months = [];
  while (month.toISOString().slice(0, 7) <= last) {
    months.push(month.toISOString().slice(0, 7));
    month.setUTCMonth(month.getUTCMonth() + 1);
  }
  return months;
}

function registrationTrend(rows, from, to, days) {
  const grouping = days <= 35 ? "day" : days <= 120 ? "week" : "month";
  const counts = new Map(rows.map((row) => [row._id, row.count]));
  const buckets = new Map();
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    let period = grouping === "month" ? day.slice(0, 7) : day;
    if (grouping === "week") {
      const weekday = new Date(day + "T00:00:00Z").getUTCDay();
      const monday = shiftDay(day, -((weekday + 6) % 7));
      period = monday < from ? from : monday;
    }
    buckets.set(period, (buckets.get(period) || 0) + (counts.get(day) || 0));
  }
  return { grouping, items: Array.from(buckets, ([period, count]) => ({ period, count })) };
}

async function slotUtilization(from, to, now) {
  const [trainers, schedule] = await Promise.all([
    Trainer.find({ active: true }).select("name workingDays slots").sort({ name: 1 }).lean(),
    gymSchedule(now),
  ]);
  const enabled = trainers.map((trainer) => ({
    trainer, slots: (trainer.slots || []).filter((slot) => slot.active &&
      withinHours(slot.start, trainer.workingDays || [], schedule?.hours || [])),
  })).filter((row) => row.slots.length);
  if (!enabled.length) return [];
  const used = await PersonalTraining.aggregate([
    { $match: { status: "purchased", trainerId: { $in: enabled.map(({ trainer }) => trainer._id) },
      startsAt: { $lt: new Date(Date.parse(to) + 2 * dayMs) }, expiresAt: { $gt: new Date(Date.parse(from) - dayMs) } } },
    { $match: { $expr: { $and: [{ $lt: ["$startsAt", midnight(shiftDay(to, 1))] }, { $gt: ["$expiresAt", midnight(from)] }] } } },
    { $group: { _id: { trainerId: "$trainerId", slotId: "$slotId", start: "$slotStart" } } },
  ]);
  const booked = new Set(used.map(({ _id }) => [_id.trainerId, _id.slotId, _id.start].join(":")));
  return enabled.map(({ trainer, slots }) => ({
    name: trainer.name, capacity: slots.length,
    occupied: slots.filter((slot) => booked.has([trainer._id, slot._id, slot.start].join(":"))).length,
  })).sort((a, b) => b.occupied / b.capacity - a.occupied / a.capacity || a.name.localeCompare(b.name));
}

function revenueBreakdown(rows) {
  const split = { memberships: { cash: 0, online: 0, total: 0 }, training: { cash: 0, online: 0, total: 0 } };
  for (const { _id: { source, method }, amountPaise } of rows) {
    split[source][method] += amountPaise;
    split[source].total += amountPaise;
  }
  return { ...split, total: {
    cash: split.memberships.cash + split.training.cash,
    online: split.memberships.online + split.training.online,
    total: split.memberships.total + split.training.total,
  } };
}

async function analytics(query) {
  const dates = period(query, true);
  const { from, to, grouping } = dates;
  const now = new Date();
  const today = dayAt(now);
  if (to > today) fail(400, "Choose an end date no later than today");
  const days = (Date.parse(to) - Date.parse(from)) / dayMs + 1;
  const previousFrom = shiftDay(from, -days);
  const periodEnd = to === today ? now : { $subtract: [midnight(shiftDay(to, 1)), 1] };
  const selected = { $match: { day: { $gte: from }, type: "collection" } };
  const amount = { $sum: "$amountPaise" };
  const sourceAmount = (source) => ({ $sum: { $cond: [{ $eq: ["$source", source] }, "$amountPaise", 0] } });
  const [revenue, registrations, retention, attendance, plans, utilization] = await Promise.all([
    Payment.aggregate([...transactions({ from: previousFrom, to }, { revenue: true }).pipeline,
      { $set: {
        source: { $cond: [{ $ifNull: ["$trainingId", false] }, "training", "memberships"] },
        channel: { $cond: [{ $eq: ["$method", "cash"] }, "cash", "online"] },
      } },
      { $facet: {
        breakdown: [selected, { $group: { _id: { source: "$source", method: "$channel" }, amountPaise: amount } }],
        trend: [selected, { $group: { _id: label("$date", formats[grouping]), amountPaise: amount } }, { $sort: { _id: 1 } }],
        previous: [{ $match: { day: { $lt: from }, type: "collection" } }, { $group: { _id: null, amountPaise: amount } }],
        refunds: [{ $match: { day: { $gte: from }, type: "refund" } }, { $group: { _id: "$channel", amountPaise: amount } }],
        monthly: [selected, { $group: { _id: label("$date", formats.monthly), memberships: sourceAmount("memberships"), training: sourceAmount("training") } }],
        trainers: [selected, { $match: { source: "training" } }, { $sort: { date: -1, _id: -1 } },
          { $group: { _id: { $ifNull: ["$trainerId", "$planName"] }, name: { $first: "$planName" }, count: { $sum: 1 } } },
          { $sort: { count: -1, name: 1 } }],
      } }]),
    User.aggregate([{ $match: { role: "user" } }, ...localRange("createdAt", from, to),
      { $group: { _id: "$reportDay", count: { $sum: 1 } } }]),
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
    Membership.aggregate([{ $match: to === today ? activeAt(now) : {
      $expr: { $and: [{ $lte: ["$startsAt", periodEnd] }, { $gt: ["$expiresAt", periodEnd] },
        { $or: [{ $eq: [{ $ifNull: ["$revokedAt", null] }, null] }, { $gt: ["$revokedAt", periodEnd] }] }] },
    } }, { $sort: { expiresAt: -1, _id: -1 } },
      { $group: { _id: "$userId", planId: { $first: "$planId" }, planName: { $first: "$planName" } } },
      { $group: { _id: "$planId", planName: { $first: "$planName" }, count: { $sum: 1 } } }, { $sort: { count: -1, planName: 1 } }]),
    slotUtilization(from, to, now),
  ]);
  const cohort = retention[0] || { expired: 0, renewed: 0, mature: 0, retained: 0 };
  const [finance] = revenue;
  const breakdown = revenueBreakdown(finance.breakdown);
  const refunds = Object.fromEntries(finance.refunds.map((row) => [row._id, -row.amountPaise]));
  const historicalRefundsPaise = (refunds.cash || 0) + (refunds.online || 0);
  const totalRevenuePaise = breakdown.total.total;
  const previousRevenuePaise = finance.previous[0]?.amountPaise || 0;
  const attendanceHours = Array.from({ length: 7 }, () => Array(24).fill(0));
  for (const { _id: { day, hour }, count } of attendance) {
    const weekday = (new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7;
    attendanceHours[weekday][hour] += count;
  }
  const monthly = new Map(finance.monthly.map((row) => [row._id, row]));
  return {
    ...dates, timezone, breakdown, totalRevenuePaise, previousRevenuePaise,
    historicalRefundsPaise, netRevenuePaise: totalRevenuePaise - historicalRefundsPaise,
    revenueGrowth: previousRevenuePaise > 0 ? 100 * (totalRevenuePaise - previousRevenuePaise) / previousRevenuePaise : null,
    activeMemberships: plans.reduce((sum, row) => sum + row.count, 0),
    newMembers: registrations.reduce((sum, row) => sum + row.count, 0),
    renewal: { renewed: cohort.renewed, eligible: cohort.expired },
    retention: { retained: cohort.retained, eligible: cohort.mature },
    revenueTrend: finance.trend, popularPlans: plans, popularTrainers: finance.trainers, slotUtilization: utilization,
    attendanceHours, attendanceWeekdays: attendanceHours.map((hours) => hours.reduce((sum, count) => sum + count, 0)),
    monthlyRevenue: monthsInPeriod(from, to).map((month) => ({
      month, memberships: monthly.get(month)?.memberships ?? 0, training: monthly.get(month)?.training ?? 0,
    })),
    memberGrowth: registrationTrend(registrations, from, to, days),
  };
}
exports.analytics = async (req, res) => res.json(await analytics(req.query));

const definitions = {
  members: [User, "createdAt", { role: "user" }, ["name", "email", "phone", "active", "createdAt"]],
  memberships: [Membership, "startsAt", {}, ["userId", "planName", "pricePaise", "startsAt", "expiresAt", "revokedAt", "purchaseType"]],
  attendance: [Attendance, "checkedInAt", {}, ["userId", "attendanceDate", "checkedInAt", "source"]],
};
async function report(type, query) {
  if (type === "analytics") {
    const data = await analytics(query);
    const dates = { from: data.from, to: data.to, grouping: data.grouping };
    const rounded = (value) => value == null ? "—" : Math.round(value * 10) / 10;
    const breakdown = [["Gym memberships", data.breakdown.memberships], ["Personal training", data.breakdown.training], ["Total", data.breakdown.total]];
    return { dates, headers: ["Metric", "Period or category", "Value"], rows: [
      ...breakdown.flatMap(([name, row]) => [
        ["Revenue (paise)", name, row.total], ["Cash collected (paise)", name, row.cash], ["Online payments (paise)", name, row.online],
      ]),
      ["Historical refunds (paise)", "", data.historicalRefundsPaise],
      ["Net after refunds (paise)", "", data.netRevenuePaise],
      ["Previous period revenue (paise)", "", data.previousRevenuePaise],
      ["Revenue growth (%)", "", rounded(data.revenueGrowth)],
      ["On-time renewal rate (%)", "", rounded(data.renewal.eligible ? 100 * data.renewal.renewed / data.renewal.eligible : null)],
      ["30-day retention (%)", "", rounded(data.retention.eligible ? 100 * data.retention.retained / data.retention.eligible : null)],
      ...data.monthlyRevenue.flatMap((row) => [
        ["Monthly membership revenue (paise)", row.month, row.memberships],
        ["Monthly training revenue (paise)", row.month, row.training],
      ]),
      ...data.memberGrowth.items.map((row) => ["New registrations by " + data.memberGrowth.grouping, row.period, row.count]),
      ...data.popularPlans.map((row) => ["Memberships active at period end", row.planName, row.count]),
      ...data.popularTrainers.map((row) => ["Paid training bookings", row.name, row.count]),
      ...data.slotUtilization.flatMap((row) => [
        ["Current trainer slots", row.name, row.capacity],
        ["Current trainer slots used during the period", row.name, row.occupied],
        ["Trainer slot utilization (%)", row.name, rounded(100 * row.occupied / row.capacity)],
      ]),
      ...data.attendanceWeekdays.map((count, day) => ["Check-ins by weekday", weekdays[day], count]),
      ...data.attendanceHours.flatMap((hours, day) => hours.map((count, hour) =>
        ["Check-ins by weekday and hour", weekdays[day] + " " + String(hour).padStart(2, "0") + ":00", count])),
    ] };
  }
  const dates = period(query);
  const { from, to } = dates;
  const statusOptions = { members: ["active", "inactive"], memberships: ["current", "expired"],
    payments: statuses };
  if (query.status !== undefined && !Object.hasOwn(statusOptions, type)) fail(400, "This report does not support a status filter");
  if (query.status !== undefined && !statusOptions[type].includes(query.status)) fail(400, "Invalid report status");
  let model, pipeline, headers;
  if (type === "payments") {
    model = Payment;
    pipeline = [...transactions({ ...query, from, to }, { deduplicate: true }).pipeline, ...rowDetails];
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
