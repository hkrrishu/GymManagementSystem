const { Schema, model } = require("mongoose");
const schema = new Schema({
  _id: String,
  userId: { type: Schema.Types.ObjectId, required: true },
  category: { type: String, enum: ["membership", "payment", "training", "refund", "dues", "announcement", "closure", "feedback", "support"], required: true },
  title: { type: String, required: true },
  message: String,
  date: { type: Date, required: true },
  readAt: Date,
});
schema.index({ userId: 1, date: -1, _id: -1 });
schema.index({ userId: 1, readAt: 1 });
module.exports = model("Notification", schema);
