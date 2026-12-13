const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  planId: { type: Schema.Types.ObjectId, ref: "MembershipPlan", required: true },
  paymentId: { type: Schema.Types.ObjectId, ref: "Payment", required: true, unique: true },
  cashReference: String,
  revokedAt: Date,
  revokedBy: Schema.Types.ObjectId,
  planName: { type: String, required: true },
  pricePaise: { type: Number, required: true, min: 100, validate: Number.isSafeInteger },
  benefits: { type: [{ type: String, trim: true, minlength: 1, maxlength: 160 }], validate: (items) => items.length <= 12 },
  durationDays: { type: Number, required: true, min: 1, validate: Number.isSafeInteger },
  purchaseType: { type: String, enum: ["initial", "renewal"] },
  startsAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  reminderSentAt: Date,
  reminderClaimUntil: Date,
}, { timestamps: true });
schema.index({ userId: 1, expiresAt: -1 });
schema.index({ planId: 1, expiresAt: -1 });
schema.index({ expiresAt: 1 });
module.exports = model("Membership", schema);
