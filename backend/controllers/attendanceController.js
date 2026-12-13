const QRCode = require("qrcode");
const { Attendance, Membership, User } = require("../models");
const { appUrl, timezone } = require("../utils/config");
const { activeAt, dayAt, dateKey, timestamp } = require("../utils/dates");
const validate = require("../utils/validation");

exports.eligibility = async (req, res) => {
  const now = new Date();
  const today = dayAt(now);
  const [membership, record] = await Promise.all([
    Membership.findOne({ userId: req.user._id, ...activeAt(now) }).select("planName expiresAt").lean(),
    Attendance.findOne({ userId: req.user._id, attendanceDate: today }).lean(),
  ]);
  res.json({ eligible: !!membership, membership, record, today, timezone });
};

exports.checkIn = async (req, res) => {
  const now = new Date();
  const filter = { userId: req.user._id, attendanceDate: dayAt(now) };
  if (!await Membership.exists({ userId: req.user._id, ...activeAt(now) })) {
    validate.fail(403, "An active membership is required to check in");
  }
  const prior = await Attendance.findOne(filter).lean();
  if (prior) return res.json({ record: prior, alreadyMarked: true });
  try {
    const record = await Attendance.create({
      ...filter, checkedInAt: now, source: "member", recordedBy: req.user._id,
    });
    res.status(201).json({ record, alreadyMarked: false });
  } catch (error) {
    if (error.code !== 11000) throw error;
    const record = await Attendance.findOne(filter).lean();
    if (!record) throw error;
    res.json({ record, alreadyMarked: true });
  }
};

exports.month = async (req, res) => {
  const month = req.query.month === undefined ? dayAt().slice(0, 7) : req.query.month;
  const start = dateKey(typeof month === "string" ? month + "-01" : null);
  const items = await Attendance.find({ userId: req.user._id, attendanceDate: { $gte: start, $lte: month + "-31" } })
    .select("attendanceDate checkedInAt").sort({ attendanceDate: 1 }).lean();
  res.json({ items, month, today: dayAt(), timezone, total: items.length });
};

exports.mine = async (req, res) =>
  res.json(await validate.paginated(Attendance, { userId: req.user._id }, req.query, { checkedInAt: -1, _id: -1 }));

exports.all = async (req, res) => {
  const filter = {};
  if (req.query.date !== "all") filter.attendanceDate = dateKey(req.query.date ?? dayAt());
  if (req.query.q) {
    const pattern = validate.search(req.query.q);
    const ids = await User.find({ role: "user", $or: [{ name: pattern }, { email: pattern }] }).distinct("_id");
    filter.userId = { $in: ids };
  }
  res.json({ today: dayAt(), timezone, ...await validate.paginated(Attendance, filter, req.query, { checkedInAt: -1, _id: -1 }, { path: "userId", select: "name email active" }) });
};

async function attendanceFields(req) {
  const userId = validate.id(req.body.userId);
  if (!await User.exists({ _id: userId, role: "user" })) validate.fail(404, "Member not found");
  const checkedInAt = timestamp(req.body.checkedInAt);
  if (!await Membership.exists({ userId, ...activeAt(checkedInAt) })) {
    validate.fail(403, "The member needs a membership covering the check-in time");
  }
  return { userId, checkedInAt, attendanceDate: dayAt(checkedInAt), source: "admin", recordedBy: req.user._id };
}

exports.create = async (req, res) => res.status(201).json(await Attendance.create(await attendanceFields(req)));
exports.update = async (req, res) => {
  const record = await Attendance.findByIdAndUpdate(validate.id(req.params.id), await attendanceFields(req), { runValidators: true, returnDocument: "after" });
  if (!record) validate.fail(404, "Attendance record not found");
  res.json(record);
};

exports.remove = async (req, res) => {
  if (!await Attendance.findByIdAndDelete(validate.id(req.params.id))) validate.fail(404, "Attendance record not found");
  res.json({ success: true });
};

exports.qr = async (req, res) => {
  const url = appUrl + "/attendance.html";
  const qr = await QRCode.toDataURL(url, { width: 480, margin: 3, errorCorrectionLevel: "M" });
  res.json({ url, qr });
};
