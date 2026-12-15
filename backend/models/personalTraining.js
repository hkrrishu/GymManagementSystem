const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  trainerId: { type: Schema.Types.ObjectId, ref: "Trainer", required: true },
  paymentId: { type: Schema.Types.ObjectId, ref: "Payment", unique: true, sparse: true },
  trainerName: { type: String, required: true },
  pricePaise: { type: Number, required: true, min: 100, validate: Number.isSafeInteger },
  specialization: String,
  imageUrl: String,
  slotId: Schema.Types.ObjectId,
  slotStart: String,
  workingDays: [Number],
  renewalOf: Schema.Types.ObjectId,
  reservedUntil: Date,
  openPaymentId: Schema.Types.ObjectId,
  paymentMethod: String,
  paymentOrderId: String,
  startsAt: Date,
  expiresAt: Date,
  status: { type: String, enum: ["requested", "pending", "approved", "purchased", "rejected", "cancelled"], default: "requested", required: true },
}, { timestamps: true });
schema.index({ userId: 1, trainerId: 1 }, { unique: true, partialFilterExpression: { status: "requested" } });
schema.index({ trainerId: 1, createdAt: -1 });
schema.index({ userId: 1, createdAt: -1 });
schema.index({ trainerId: 1, slotId: 1, status: 1, expiresAt: -1 });
module.exports = model("PersonalTraining", schema);
