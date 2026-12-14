const { Schema, model } = require("mongoose");
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  category: { type: String, enum: ["feedback", "complaint", "suggestion"], required: true },
  subject: { type: String, required: true, maxlength: 120 },
  message: { type: String, required: true, maxlength: 2000 },
  rating: { type: Number, min: 1, max: 5 },
  status: { type: String, enum: ["open", "reviewed", "resolved"], default: "open" },
  response: { type: String, maxlength: 2000 },
}, { timestamps: true });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ status: 1, createdAt: -1 });
module.exports = model("Feedback", schema);
