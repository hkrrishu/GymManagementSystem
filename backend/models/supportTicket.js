const { Schema, model } = require("mongoose");
const reply = new Schema({
  author: { type: String, enum: ["owner", "member"], required: true },
  message: { type: String, required: true, maxlength: 2000 },
  date: { type: Date, default: Date.now },
});
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  reference: { type: String, required: true, unique: true },
  category: { type: String, enum: ["membership", "payment", "attendance", "account", "other"], required: true },
  subject: { type: String, required: true, maxlength: 120 },
  description: { type: String, required: true, maxlength: 2000 },
  priority: { type: String, enum: ["low", "normal", "high"], default: "normal" },
  status: { type: String, enum: ["open", "in-progress", "resolved", "closed"], default: "open" },
  replies: [reply],
}, { timestamps: true });
schema.index({ userId: 1, updatedAt: -1 });
schema.index({ status: 1, updatedAt: -1 });
module.exports = model("SupportTicket", schema);
