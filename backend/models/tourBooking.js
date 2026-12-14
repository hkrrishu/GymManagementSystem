const { Schema, model } = require("mongoose");
const schema = new Schema({
  name: { type: String, required: true, maxlength: 100 },
  email: { type: String, required: true, maxlength: 254 },
  phone: { type: String, required: true },
  date: { type: String, required: true },
  time: { type: String, required: true },
  message: { type: String, maxlength: 1000 },
  status: { type: String, enum: ["pending", "approved", "rejected", "cancelled", "completed"], default: "pending" },
  submissionKey: { type: String, required: true, unique: true, select: false },
}, { timestamps: true });
schema.index({ status: 1, date: 1, time: 1 });
schema.index({ date: 1, time: 1 }, { unique: true, partialFilterExpression: { status: "approved" }, name: "approved_tour_slot" });
module.exports = model("TourBooking", schema);
