const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  planId: { type: Schema.Types.ObjectId, ref: "MembershipPlan", required() { return !this.trainingId; } },
  trainingId: { type: Schema.Types.ObjectId, ref: "PersonalTraining" },
  trainerId: { type: Schema.Types.ObjectId, ref: "Trainer" },
  reconcileAfter: { type: Date, select: false },
  planName: { type: String, required: true },
  benefits: { type: [{ type: String, trim: true, minlength: 1, maxlength: 160 }], validate: (items) => items.length <= 12 },
  durationDays: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  amountPaise: { type: Number, required: true, min: 100, validate: Number.isSafeInteger },
  currency: { type: String, default: "INR", enum: ["INR"] },
  orderId: { type: String, required: true, unique: true },
  memberName: String,
  method: { type: String, enum: ["cashfree", "cash"], default: "cashfree" },
  termsAcceptedAt: Date,
  acceptedTerms: String,
  reviewedBy: { type: Schema.Types.ObjectId, ref: "User" },
  reviewedAt: Date,
  transactionId: { type: String, unique: true, sparse: true },
  status: { type: String, enum: ["pending", "paid", "failed", "cancelled", "rejected"], default: "pending" },
  checkoutOpen: { type: Boolean, default: true },
  checkoutExpiresAt: { type: Date, required() { return this.method !== "cash"; } },
  paymentSessionId: { type: String, select: false },
  paidAt: Date,
}, { timestamps: true });
schema.index({ userId: 1 }, { unique: true, partialFilterExpression: { checkoutOpen: true } });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ status: 1, paidAt: -1 });
schema.index({ trainerId: 1, checkoutOpen: 1, checkoutExpiresAt: 1 });
schema.index({ paidAt: -1 });
schema.index({ createdAt: -1 }, { partialFilterExpression: { paidAt: null } });
module.exports = model("Payment", schema);
