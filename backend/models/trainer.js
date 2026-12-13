const { Schema, model } = require("mongoose");

const schema = new Schema({
  name: { type: String, required: true, trim: true, maxlength: 80 },
  specialization: { type: String, required: true, trim: true, maxlength: 120 },
  bio: { type: String, required: true, trim: true, maxlength: 650 },
  imageUrl: { type: String, maxlength: 1024 },
  pricePaise: { type: Number, required: true, min: 100, max: 100000000, validate: Number.isSafeInteger },
  active: { type: Boolean, default: true, required: true },
}, { timestamps: true });
schema.index({ active: 1, name: 1 });
module.exports = model("Trainer", schema);
