const { randomBytes, createHash } = require("node:crypto");
const bcrypt = require("bcrypt");
const PDFDocument = require("pdfkit");
const { User } = require("../models");
const { membershipPeriods } = require("../services/membershipService");
const { notify } = require("../services/emailService");
const photos = require("../services/profilePhotos");
const { clearSession } = require("../middleware/auth");
const { dayAt } = require("../utils/dates");
const { id, fail, password } = require("../utils/validation");

const digest = (token) => createHash("sha256").update(token).digest("hex");
exports.forgot = async (req, res) => {
  const email = typeof req.body.email === "string" ? req.body.email.trim().toLowerCase() : "";
  res.status(202).json({ message: "If an active account exists for that email, a reset link will be sent." });
  if (!email || email.length > 254) return;
  const token = randomBytes(32).toString("hex");
  try {
    const user = await User.findOneAndUpdate({ email, active: true, $or: [
      { resetExpiresAt: null }, { resetExpiresAt: { $lte: new Date(Date.now() + 14 * 60000) } },
    ] }, { resetDigest: digest(token), resetExpiresAt: new Date(Date.now() + 15 * 60000) });
    if (user) await notify("reset", user, null, null, "/reset-password.html#token=" + token);
  } catch (error) { console.error("Password reset delivery:", error.name); }
};

exports.reset = async (req, res) => {
  const { token } = req.body;
  if (typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) fail(400, "Reset link is invalid or expired");
  const filter = { resetDigest: digest(token), resetExpiresAt: { $gt: new Date() }, active: true };
  const nextPassword = password(req.body.password);
  if (!await User.exists(filter)) fail(400, "Reset link is invalid or expired");
  const hash = await bcrypt.hash(nextPassword, 12);
  filter.resetExpiresAt.$gt = new Date();
  const result = await User.updateOne(filter, {
    $set: { password: hash }, $unset: { resetDigest: 1, resetExpiresAt: 1 }, $inc: { sessionVersion: 1 },
  });
  if (!result.modifiedCount) fail(400, "Reset link is invalid or expired");
  clearSession(res);
  res.json({ success: true });
};

async function target(req) {
  const memberId = id(req.params.id);
  if (req.user.role !== "admin" && !req.user._id.equals(memberId)) fail(404, "Member not found");
  const user = await User.findOne({ _id: memberId, role: "user" }).select("+photoKey");
  if (!user) fail(404, "Member not found");
  return user;
}

exports.photo = async (req, res) => {
  const user = await target(req);
  if (!user.photoKey) return res.status(404).end();
  res.type("image/jpeg").send(await photos.read(user.photoKey));
};

exports.upload = async (req, res) => {
  const bytes = await photos.normalize(req.body);
  const photoKey = await photos.upload(req.user.id, bytes);
  let previous;
  try {
    previous = await User.findOneAndUpdate({ _id: req.user.id, active: true }, { photoKey }).select("+photoKey");
    if (!previous) fail(404, "Member not found");
  } catch (error) {
    await photos.remove(photoKey);
    throw error;
  }
  await photos.remove(previous.photoKey);
  res.json({ photoUrl: "/api/user/photo/" + req.user.id });
};

exports.remove = async (req, res) => {
  const previous = await User.findByIdAndUpdate(req.user.id, { $unset: { photoKey: 1 } }).select("+photoKey");
  await photos.remove(previous?.photoKey);
  res.json({ photoUrl: null });
};

exports.card = async (req, res) => {
  const user = await target(req);
  const { current } = await membershipPeriods(user._id, new Date());
  const last = current || await require("../models/membership").findOne({ userId: user._id, startsAt: { $lte: new Date() } }).sort({ expiresAt: -1 });
  const status = !user.active || !last || last.revokedAt ? "Inactive" : current ? "Active" : "Expired";
  const photo = user.photoKey ? await photos.read(user.photoKey).catch(() => null) : null;
  const doc = new PDFDocument({ size: [460, 280], margin: 24 });
  res.attachment("GymPulse_Membership_" + user.id + ".pdf").type("application/pdf");
  doc.pipe(res);
  doc.rect(0, 0, 460, 280).fill("#080b0a").rect(0, 0, 460, 4).fill("#1fce7e");
  doc.fillColor("#eaebe9").font("Helvetica-Bold").fontSize(19).text("GymPulse", 24, 24);
  doc.fillColor("#1fce7e").fontSize(11).text("MEMBERSHIP CARD  /  " + status.toUpperCase(), 24, 52);
  if (photo) doc.image(photo, 24, 83, { width: 79 });
  else {
    doc.roundedRect(24, 83, 79, 79, 12).fill("#0e1f18").fillColor("#1fce7e");
    doc.fontSize(22).text(user.name.split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase(), 24, 110, { width: 79, align: "center" });
  }
  doc.fillColor("#eaebe9").fontSize(16).text(user.name, 122, 84, { width: 310 });
  doc.font("Helvetica").fontSize(10).text("Member ID  " + user.id).moveDown(0.6)
    .text("Plan  " + (last?.planName || "No membership")).moveDown(0.6)
    .text("Expiry  " + (last ? dayAt(last.expiresAt) : "Not applicable"));
  doc.fillColor("#a9aca9").text("TRAIN. TRACK. TRANSFORM.", 24, 246, { lineBreak: false });
  doc.end();
};
