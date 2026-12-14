const { Schema, model } = require("mongoose");

const schema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  email: { type: String, required: true, lowercase: true, trim: true, unique: true, maxlength: 254, match: /^[^\s@]+@[^\s@]+\.[^\s@]+$/ },
  phone: { type: String, required: true, match: /^[6-9]\d{9}$/ },
  password: { type: String, required: true, select: false },
  role: { type: String, enum: ["admin", "user"], default: "user", required: true },
  active: { type: Boolean, default: true, required: true },
  emergencyName: { type: String, maxlength: 80 },
  emergencyRelationship: { type: String, maxlength: 50 },
  emergencyPhone: String,
  birthDate: String,
  photoKey: { type: String, select: false },
  resetDigest: { type: String, select: false },
  resetExpiresAt: { type: Date, select: false },
  membershipVersion: { type: Number, select: false },
  sessionVersion: { type: Number, default: 0, select: false },
}, { timestamps: true });
schema.index({ role: 1, createdAt: -1 });
schema.index({ resetDigest: 1 }, { unique: true, sparse: true });
module.exports = model("User", schema);
