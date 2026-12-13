const { Schema, model } = require("mongoose");

const schema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  description: { type: String, required: true, trim: true, maxlength: 500 },
  pricePaise: { type: Number, required: true, min: 100, max: 100000000, validate: Number.isSafeInteger },
  benefits: { type: [{ type: String, trim: true, minlength: 1, maxlength: 160 }], validate: (items) => items.length <= 12 },
  durationDays: { type: Number, required: true, min: 1, max: 3650, validate: Number.isSafeInteger },
  active: { type: Boolean, default: true, required: true },
}, { timestamps: true });
schema.index({ active: 1, pricePaise: 1 });
module.exports = model("MembershipPlan", schema);
