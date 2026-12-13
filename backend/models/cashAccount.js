const { Schema, model } = require("mongoose");
const schema = new Schema({
  userId: { type: Schema.Types.ObjectId, required: true },
  planId: { type: Schema.Types.ObjectId, required: true },
  planName: { type: String, required: true },
  memberName: { type: String, required: true },
  reference: { type: String, required: true, unique: true },
  amountPaise: { type: Number, required: true },
  outstandingPaise: { type: Number, required: true },
  receivedPaise: { type: Number, required: true },
  dueAt: Date,
  durationDays: Number,
  benefits: [String],
  membershipId: Schema.Types.ObjectId,
}, { timestamps: true });
schema.index({ userId: 1, outstandingPaise: 1 });
module.exports = model("CashAccount", schema);
