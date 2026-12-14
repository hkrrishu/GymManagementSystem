const { Schema, model } = require("mongoose");
const hours = new Schema({
  weekday: { type: Number, min: 0, max: 6, required: true },
  opens: { type: String, required: true },
  closes: { type: String, required: true },
}, { _id: false });
const schema = new Schema({
  kind: { type: String, enum: ["announcement", "closure", "schedule", "rule"], required: true },
  title: { type: String, maxlength: 100 },
  message: { type: String, maxlength: 2000 },
  starts: String,
  ends: String,
  published: { type: Boolean, default: false },
  archived: { type: Boolean, default: false },
  hours: { type: [hours], default: undefined },
  ownerId: { type: Schema.Types.ObjectId, ref: "User", required: true },
}, { timestamps: true });
schema.index({ kind: 1, starts: 1 });
schema.index({ starts: 1 }, { unique: true, partialFilterExpression: { kind: "schedule" }, name: "unique_schedule_day" });
module.exports = model("GymOperation", schema);
