const { Schema, model } = require("mongoose");
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  month: { type: String, required: true, match: /^\d{4}-\d{2}$/ },
  target: { type: Number, min: 1, max: 31, required: true, validate: Number.isSafeInteger },
}, { timestamps: true });
schema.index({ userId: 1, month: 1 }, { unique: true });
module.exports = model("AttendanceGoal", schema);
