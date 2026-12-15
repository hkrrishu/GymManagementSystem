const bcrypt = require("bcrypt");
const { User, Membership, Attendance, Payment, PersonalTraining } = require("../models");
const { startSession, clearSession } = require("../middleware/auth");
const { notify } = require("../services/emailService");
const { timezone, jwtSecret } = require("../utils/config");
const lifecycle = require("../services/membershipService");
const training = require("../services/trainingService");
const { refreshExpiredTraining } = require("./paymentController");
const { paymentHistory, pendingCash, paymentTerms } = require("../services/financeService");
const { dayAt, dateKey, dayMs, membershipStatus } = require("../utils/dates");
const validate = require("../utils/validation");

function profile(user) {
  return {
    _id: user._id, name: user.name, email: user.email, phone: user.phone, role: user.role,
    active: user.active, createdAt: user.createdAt,
    photoUrl: user.photoKey ? "/api/user/photo/" + user._id : null,
  };
}

function fields(body) {
  return {
    name: validate.text(body.name, "Name", 80),
    email: validate.email(body.email),
    phone: validate.phone(body.phone),
  };
}

async function addMember(body, role = "user") {
  const user = await User.create({
    ...fields(body),
    password: await bcrypt.hash(validate.password(body.password), 12),
    role,
  });
  if (role === "user") await notify("welcome", user);
  return user;
}

async function memberOverview(user) {
  const now = new Date();
  const today = dayAt(now);
  const [periods, last, trainings, attendanceTotal, monthAttendance, payments, pending] = await Promise.all([
    lifecycle.membershipPeriods(user._id, now),
    Membership.findOne({ userId: user._id,  $or: [{ expiresAt: { $lte: now } }, { revokedAt: { $lte: now } }] }).sort({ expiresAt: -1 }).lean(),
    PersonalTraining.find({ userId: user._id }).populate("trainerId", "name specialization imageUrl active").sort({ createdAt: -1 }).limit(10).lean(),
    Attendance.countDocuments({ userId: user._id }),
    Attendance.countDocuments({ userId: user._id, attendanceDate: { $gte: today.slice(0, 7) + "-01", $lte: today } }),
    paymentHistory({ limit: 5 }, { userId: user._id }),
    Payment.findOne({ ...pendingCash, userId: user._id }).select("planName amountPaise createdAt").lean(),
  ]);
  const membership = periods.current || last;
  return {
    user: privateProfile(user), membership, trainings: trainings.map((row) => training.view(row, now)),
    attendanceTotal, monthAttendance, payments: payments.items, today, timezone,
    pendingCash: pending, paymentTerms,
    upcoming: periods.upcoming, renewal: periods.renewal, serverNow: now,
    membershipStatus: membershipStatus(membership, now),
    remainingDays: membership ? Math.max(0, Math.ceil((+membership.expiresAt - +now) / dayMs)) : 0,
  };
}

exports.signup = async (req, res) => {
  jwtSecret();
  const user = await addMember(req.body);
  startSession(res, user);
  res.status(201).json({ user: profile(user) });
};

exports.login = async (req, res) => {
  const identifier = validate.text(req.body.identifier, "Email or mobile number", 254);
  validate.text(req.body.password, "Password", 72);
  if (Buffer.byteLength(req.body.password) > 72) validate.fail(401, "Invalid login credentials");
  const filter = identifier.includes("@") ? { email: validate.email(identifier) } : { phone: validate.phone(identifier) };
  const users = await User.find(filter).select("+password +sessionVersion").limit(2);
  if (users.length > 1) validate.fail(400, "Use your email address to sign in");
  const user = users[0];
  const hash = user?.password || "$2b$12$EMFck1iLPgXJUy1htWsQwufyJqWjbk7DZVWTvBPIQXyJx4svLQhae";
  const matches = await bcrypt.compare(req.body.password, hash);
  if (!matches || !user?.active) validate.fail(401, "Invalid login credentials");
  startSession(res, user);
  res.json({ user: profile(user) });
};

exports.logout = async (req, res) => {
  await User.updateOne({ _id: req.user._id, sessionVersion: req.user.sessionVersion }, { $inc: { sessionVersion: 1 } });
  clearSession(res);
  res.json({ success: true });
};

function privateProfile(user) {
  return { ...profile(user), emergencyName: user.emergencyName, emergencyRelationship: user.emergencyRelationship,
    emergencyPhone: user.emergencyPhone, birthDate: user.birthDate };
}

exports.getProfile = (req, res) => res.json({ user: privateProfile(req.user) });
exports.updateProfile = async (req, res) => {
  const updates = fields(req.body);
  if (req.user.role === "user") {
    for (const [name, max] of [["emergencyName", 80], ["emergencyRelationship", 50]]) {
      if (req.body[name] !== undefined) updates[name] = validate.text(req.body[name], name, max, true);
    }
    if (req.body.emergencyPhone !== undefined) updates.emergencyPhone = req.body.emergencyPhone === "" ? "" : validate.phone(req.body.emergencyPhone);
    if (req.body.birthDate !== undefined) {
      updates.birthDate = req.body.birthDate === "" ? "" : dateKey(req.body.birthDate);
      if (updates.birthDate > dayAt() || (updates.birthDate && updates.birthDate < "1900-01-01")) validate.fail(400, "Enter a valid date of birth");
    }
  }
  const update = { $set: updates };
  if (updates.email !== req.user.email) update.$unset = { resetDigest: 1, resetExpiresAt: 1 };
  const user = await User.findByIdAndUpdate(req.user._id, update, { runValidators: true, returnDocument: "after" }).select("+photoKey");
  res.json({ user: privateProfile(user) });
};
exports.dashboard = async (req, res) => res.json(await memberOverview(req.user));
exports.paymentHistory = async (req, res) => {
  const filter = { userId: req.user._id };
  await refreshExpiredTraining(filter);
  res.json(await paymentHistory(req.query, filter));
};
exports.addMember = addMember;
exports.fields = fields;
exports.profile = profile;
exports.memberOverview = memberOverview;

exports.membershipHistory = async (req, res) => res.json(await lifecycle.history(req.user._id, req.query));
