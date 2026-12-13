const { Schema, model } = require("mongoose");

const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, ref: "User", required: true },
  trainerId: { type: Schema.Types.ObjectId, ref: "Trainer", required: true },
  paymentId: { type: Schema.Types.ObjectId, ref: "Payment", unique: true, sparse: true },
  trainerName: { type: String, required: true },
  pricePaise: { type: Number, required: true, min: 100, validate: Number.isSafeInteger },
  status: { type: String, enum: ["requested", "purchased"], default: "requested", required: true },
}, { timestamps: true });
schema.index({ userId: 1, trainerId: 1 }, { unique: true, partialFilterExpression: { status: "requested" } });
schema.index({ trainerId: 1, createdAt: -1 });
schema.index({ userId: 1, createdAt: -1 });
module.exports = model("PersonalTraining", schema);
