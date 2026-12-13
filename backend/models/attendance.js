const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  attendanceDate: { type: String, required: true, match: /^\d{4}-\d{2}-\d{2}$/ },
  checkedInAt: { type: Date, required: true },
  source: { type: String, enum: ["member", "admin"], required: true },
  recordedBy: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });
schema.index({ userId: 1, attendanceDate: 1 }, { unique: true });
schema.index({ attendanceDate: 1, checkedInAt: -1 });
module.exports = model("Attendance", schema);
