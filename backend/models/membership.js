const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  planId: { type: Schema.Types.ObjectId, ref: "MembershipPlan", required: true },
  paymentId: { type: Schema.Types.ObjectId, ref: "Payment", required: true, unique: true },
  planName: { type: String, required: true },
  pricePaise: { type: Number, required: true, min: 100, validate: Number.isSafeInteger },
  durationDays: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  startsAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  reminderSentAt: Date,
  reminderClaimUntil: Date,
}, { timestamps: true });
schema.index({ userId: 1, expiresAt: -1 });
schema.index({ planId: 1, expiresAt: -1 });
schema.index({ expiresAt: 1 });
module.exports = model("Membership", schema);
