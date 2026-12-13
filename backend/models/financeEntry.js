const { Schema, model } = require("mongoose");
const schema = new Schema({
  _id: String,
  paymentId: { immutable: true, type: Schema.Types.ObjectId, ref: "Payment", required: true },
  membershipId: { immutable: true, type: Schema.Types.ObjectId, ref: "Membership", required: true },
  userId: { immutable: true, type: Schema.Types.ObjectId, ref: "User", required: true },
  ownerId: { immutable: true, type: Schema.Types.ObjectId, ref: "User", required: true },
  method: { immutable: true, type: String, enum: ["cash", "cashfree"], required: true },
  type: { immutable: true, type: String, enum: ["collection", "refund", "grant"], required: true },
  status: { type: String, enum: ["paid", "unpaid", "pending", "failed"], required: true },
  amountPaise: { immutable: true, type: Number, min: 0, required: true, validate: Number.isSafeInteger },
  balanceAfter: { type: Number, immutable: true },
  date: { type: Date, required: true },
  providerReference: String,
  source: { type: String, immutable: true },
  note: { type: String, immutable: true },
  chargeDecision: { immutable: true, type: String, enum: ["reduce", "due"] },
  accessDecision: { immutable: true, type: String, enum: ["keep", "revoke"] },
  memberName: { type: String, immutable: true },
  planName: { type: String, immutable: true },
  fingerprint: { immutable: true, type: String, required: true, select: false },
}, { timestamps: true });
schema.index({ paymentId: 1, date: -1 });
schema.index({ userId: 1, date: -1 });
schema.index({ date: -1 });
module.exports = model("FinanceEntry", schema);
