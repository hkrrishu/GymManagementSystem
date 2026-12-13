const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  planId: { type: Schema.Types.ObjectId, ref: "MembershipPlan", required: true },
  planName: { type: String, required: true },
  durationDays: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  amountPaise: { type: Number, required: true, min: 100, validate: Number.isSafeInteger },
  currency: { type: String, default: "INR", enum: ["INR"] },
  orderId: { type: String, required: true, unique: true },
  transactionId: { type: String, unique: true, sparse: true },
  status: { type: String, enum: ["pending", "paid", "failed", "cancelled"], default: "pending" },
  checkoutOpen: { type: Boolean, default: true },
  checkoutExpiresAt: { type: Date, required: true },
  paymentSessionId: { type: String, select: false },
  paidAt: Date,
}, { timestamps: true });
schema.index({ userId: 1 }, { unique: true, partialFilterExpression: { checkoutOpen: true } });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ status: 1, paidAt: -1 });
module.exports = model("Payment", schema);
