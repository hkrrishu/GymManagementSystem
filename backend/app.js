const path = require("node:path");
const express = require("express");
const config = require("./utils/config");
const connect = require("./utils/dbConnection");
const { fail } = require("./utils/validation");

const app = express();
app.disable("x-powered-by");

app.use((req, res, next) => {
  res.set({ "X-Content-Type-Options": "nosniff", "Referrer-Policy": "strict-origin-when-cross-origin", "X-Frame-Options": "DENY" });
  next();
});

const api = express.Router();
app.use("/api", api);
api.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  const corsOrigin = req.get("Origin");
  const localOrigin = req.protocol + "://" + req.get("host");
  if (corsOrigin && corsOrigin !== config.appUrl && corsOrigin !== localOrigin) fail(403, "Origin is not allowed");
  if (!["GET", "HEAD", "OPTIONS"].includes(req.method) && req.get("sec-fetch-site") === "cross-site") {
    fail(403, "Cross-site requests are not allowed");
  }
  next();
});

api.use(express.json({
  limit: "24kb",
  verify(req, res, buffer) {
    if (/^\/payment\/webhook\/?$/i.test(req.path)) req.rawBody = buffer.toString("utf8");
  },
}));
api.use((req, res, next) => {
  if (req.method === "POST" || req.method === "PUT") {
    if (req.body === undefined) req.body = {};
    else if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) fail(400, "Send a JSON object");
  }
  next();
});
api.get("/health", (req, res) => res.json({ success: true, message: "GymPulse API is running" }));
api.use(async (req, res, next) => {
  await connect();
  next();
});
api.get("/events", require("./middleware/auth"), require("./services/events").subscribe);
api.post("/tours", require("./middleware/rateLimit")("tour", 8, 900), require("./controllers/tourController").book);
api.use("/user", require("./routes/userRoute"));
api.use("/membership", require("./routes/membershipRoute"));
api.use("/trainers", require("./routes/trainerRoute"));
api.use("/attendance", require("./routes/attendanceRoute"));
api.use("/payment", require("./routes/paymentRoute"));
api.use("/admin", require("./routes/adminRoute"));
api.use((req, res) => res.status(404).json({ message: "API route not found" }));

app.use(express.static(path.join(__dirname, "../frontend"), { extensions: ["html"] }));
app.use((req, res) => res.status(404).type("text").send("Page not found"));
app.use((error, req, res, next) => {
  if (res.headersSent) return next(error);
  const duplicate = error.code === 11000;
  const validation = error.name === "ValidationError" || error.name === "CastError";
  const status = duplicate ? 409 : validation ? 400 : error.status || 500;
  if (status >= 500) console.error("GymPulse", req.method, req.path, error.name, error.cause?.name || "");
  let message = status >= 500 && error.status === undefined ? "Internal server error" : error.message;
  if (duplicate) {
    message = error.keyPattern?.email ? "Email is already registered" :
      error.keyPattern?.attendanceDate ? "This member already has attendance for that date" : "This record already exists";
  }
  if (validation) message = "One or more fields are invalid";
  if (error.type === "entity.parse.failed") message = "Malformed JSON";
  res.status(status).json({ success: false, message });
});

if (require.main === module) {
  if (process.env.ENABLE_REMINDER_CRON === "true") require("./cron/membershipReminder").startReminders();
  app.listen(config.port, () => console.log("GymPulse listening on port " + config.port));
}
module.exports = app;
