const { randomBytes, createHash } = require("node:crypto");
const bcrypt = require("bcrypt");
const { User } = require("../models");
const { notify } = require("../services/emailService");
const photos = require("../services/profilePhotos");
const { clearSession } = require("../middleware/auth");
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
  if (req.body.password !== req.body.confirmPassword) fail(400, "Passwords do not match");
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
