const { publish } = require("../services/events");
const { GymOperation, Notification } = require("../models");
const { dayAt, shiftDay, dateKey } = require("../utils/dates");
const { id, fail, paginated, text } = require("../utils/validation");
const { syncGymNotices, syncExpiry, publicFilter } = require("../services/notifications");

const kinds = ["announcement", "rule", "closure", "schedule"];
function kind(req) {
  if (!kinds.includes(req.params.kind)) fail(400, "Invalid operation type");
  return req.params.kind;
}
function fields(type, body, editing = false) {
  if (type === "schedule") {
    if (!Array.isArray(body.hours) || body.hours.length > 7) fail(400, "Choose up to seven opening days");
    const days = new Set();
    const time = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
    for (const row of body.hours) {
      if (!row || !Number.isInteger(row.weekday) || row.weekday < 0 || row.weekday > 6 ||
          days.has(row.weekday) || typeof row.opens !== "string" || typeof row.closes !== "string" ||
          !time.test(row.opens) || !time.test(row.closes) || row.opens >= row.closes) fail(400, "Use unique days and same-day opening and closing times");
      days.add(row.weekday);
    }
    const starts = dateKey(body.starts || shiftDay(dayAt(), 1));
    if (starts <= dayAt()) fail(400, "Schedule changes must take effect after today");
    return { starts, hours: body.hours.map(({ weekday, opens, closes }) => ({ weekday, opens, closes })) };
  }
  const title = text(body.title, "Title", 100);
  const message = text(body.message, "Message", 2000, type === "closure");
  if (type === "rule") return { title, message };
  const starts = dateKey(body.starts);
  const ends = body.ends ? dateKey(body.ends) : null;
  if (type === "closure" && (!ends || (!editing && starts < dayAt()))) fail(400, "Choose today or a future closure date and an end date");
  if (ends && ends < starts) fail(400, "End date must be on or after the start date");
  return { title, message, starts, ends };
}

exports.list = async (req, res) => res.json(await paginated(GymOperation, { kind: kind(req) }, req.query, { starts: -1, createdAt: -1, _id: -1 }));
exports.create = async (req, res) => {
  const type = kind(req);
  const operation = await GymOperation.create({ kind: type, ownerId: req.user._id, ...fields(type, req.body) });
  publish(["gym", "notifications"], undefined, { global: type === "closure" || type === "schedule" });
  res.status(201).json(operation);
};
exports.edit = async (req, res) => {
  const type = kind(req);
  const filter = { _id: id(req.params.id), kind: type };
  if (type === "schedule" || type === "closure") filter.starts = { $gt: dayAt() };
  const updated = await GymOperation.findOneAndUpdate(filter, fields(type, req.body, false), { returnDocument: "after", runValidators: true });
  if (!updated) fail(404, "This record is missing or its dates already apply");
  publish(["gym", "notifications"], undefined, { global: ["closure", "schedule"].includes(type) || updated.published });
  res.json(updated);
};
exports.visibility = async (req, res) => {
  const type = kind(req);
  const action = req.body.action;
  if (!(action === "publish" && type === "announcement") && !(action === "archive" && ["announcement", "rule"].includes(type))) {
    fail(400, "Invalid publication action");
  }
  const result = await GymOperation.findOneAndUpdate({ kind: type, _id: id(req.params.id) },
    action === "publish" ? { published: true, archived: false } : { archived: true }, { returnDocument: "after" });
  if (!result) fail(404, "Record not found");
  publish(["gym", "notifications"], undefined, { global: true });
  res.json(result);
};
exports.portal = async (req, res) => {
  const today = dayAt();
  const [announcements, closures, rules, schedule] = await Promise.all([
    GymOperation.find(publicFilter("announcement", today)).sort({ starts: -1 }).limit(20).lean(),
    GymOperation.find(publicFilter("closure", today)).sort({ starts: 1 }).limit(20).lean(),
    GymOperation.find(publicFilter("rule", today)).sort({ createdAt: 1 }).limit(50).lean(),
    GymOperation.findOne({ kind: "schedule", starts: { $lte: today } }).sort({ starts: -1 }).lean(),
  ]);
  res.json({ announcements, closures, rules, schedule, today });
};
exports.notifications = async (req, res) => {
  await Promise.all([syncGymNotices(req.user._id), syncExpiry(req.user._id)]);
  const filter = { userId: req.user._id, category: { $ne: "dues" } };
  const [rows, unread] = await Promise.all([
    paginated(Notification, filter, req.query, { date: -1, _id: -1 }),
    Notification.countDocuments({ ...filter, readAt: null }),
  ]);
  res.json({ ...rows, unread });
};
exports.markRead = async (req, res) => {
  const filter = { userId: req.user._id, category: { $ne: "dues" }, readAt: null };
  if (req.body.reference !== undefined) filter._id = text(req.body.reference, "Notification reference", 150);
  await Notification.updateMany(filter, { readAt: new Date() });
  publish(["notifications"], req.user._id, { owners: false });
  res.json({ success: true });
};
