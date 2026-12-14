const { Schema, model } = require("mongoose");
module.exports = model("EmailDelivery", new Schema({
  _id: String,
  state: { type: String, enum: ["claimed", "sent", "failed"], default: "claimed" },
}, { timestamps: true }));
