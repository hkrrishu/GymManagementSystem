const { createHash } = require("node:crypto");
const RateLimit = require("../models/rateLimit");
const { fail } = require("../utils/validation");

module.exports = function rateLimit(scope, limit, seconds) {
  return async (req, res, next) => {
    const interval = seconds * 1000;
    const start = Math.floor(Date.now() / interval) * interval;
    const identity = req.user?.id || req.ip || "unknown";
    const hash = createHash("sha256").update(scope + ":" + identity + ":" + start).digest("hex");
    const update = { $inc: { count: 1 }, $setOnInsert: { expiresAt: new Date(start + interval) } };
    let row;
    try {
      row = await RateLimit.findOneAndUpdate({ _id: hash }, update, { upsert: true, returnDocument: "after" });
    } catch (error) {
      if (error.code !== 11000) throw error;
      row = await RateLimit.findByIdAndUpdate(hash, update, { returnDocument: "after" });
    }
    if (row.count > limit) {
      res.set("Retry-After", String(Math.max(1, Math.ceil((start + interval - Date.now()) / 1000))));
      fail(429, "Too many requests. Please wait before trying again.");
    }
    next();
  };
};
