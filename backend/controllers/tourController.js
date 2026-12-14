const { publish } = require("../services/events");
const { createHash } = require("node:crypto");
const { GymOperation, TourBooking } = require("../models");
const { dateKey, dayAt, shiftDay } = require("../utils/dates");
const { timezone } = require("../utils/config");
const { email, fail, id, paginated, phone, search, text } = require("../utils/validation");
const { notify } = require("../services/emailService");

const clock = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const states = {
  pending: { approve: "approved", reject: "rejected", reschedule: "pending", cancel: "cancelled" },
  approved: { reschedule: "approved", cancel: "cancelled", complete: "completed" },
};
async function validateSlot(date, time) {
  dateKey(date);
  if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):(?:00|30)$/.test(time)) fail(400, "Choose a time on the hour or half hour");
  const now = new Date();
  const today = dayAt(now);
  if (date < today || (date === today && time <= clock.format(now)) || date > shiftDay(today, 90)) {
    fail(400, "Choose a future time within the next 90 days");
  }
  const [closure, schedule] = await Promise.all([
    GymOperation.exists({ kind: "closure", starts: { $lte: date }, ends: { $gte: date } }),
    GymOperation.findOne({ kind: "schedule", starts: { $lte: date } }).sort({ starts: -1 }).lean(),
  ]);
  const weekday = new Date(date + "T00:00:00Z").getUTCDay();
  const hours = schedule?.hours.find((row) => row.weekday === weekday);
  if (closure || !hours || time < hours.opens || minutes(time) + 30 > minutes(hours.closes)) {
    fail(409, "The gym is unavailable for this 30-minute slot. Choose another date or time.");
  }
}
exports.book = async (req, res) => {
  const { date, time } = req.body;
  const name = text(req.body.name, "Full name", 100);
  const address = email(req.body.email);
  const mobile = phone(req.body.phone);
  const message = text(req.body.message, "Message", 1000, true);
  await validateSlot(date, time);
  if (await TourBooking.exists({ date, time, status: "approved" })) fail(409, "This time has already been booked");
  const submissionKey = createHash("sha256").update([address, date, time].join("|")).digest("hex");
  let booking;
  try {
    booking = await TourBooking.create({ name, email: address, phone: mobile, date, time, message, submissionKey });
  } catch (error) {
    if (error.code === 11000) fail(409, "You already requested this time");
    throw error;
  }
  publish(["tours"]);
  await notify("tourBooked", booking);
  res.status(201).json({ status: booking.status, date, time });
};
exports.list = async (req, res) => {
  const filter = {};
  if (req.query.status !== undefined) {
    if (!TourBooking.schema.path("status").enumValues.includes(req.query.status)) fail(400, "Invalid tour status");
    filter.status = req.query.status;
  }
  if (req.query.q) {
    const regex = search(req.query.q);
    filter.$or = [{ name: regex }, { email: regex }];
  }
  res.json(await paginated(TourBooking, filter, req.query, { date: 1, time: 1, _id: 1 }));
};
exports.update = async (req, res) => {
  const booking = await TourBooking.findById(id(req.params.id));
  if (!booking) fail(404, "Tour booking not found");
  const action = req.body.action;
  const transitions = states[booking.status];
  if (!transitions || typeof action !== "string" || !Object.hasOwn(transitions, action)) fail(409, "This tour cannot be updated that way");
  const { date, time } = action === "reschedule" ? req.body : booking;
  if (action === "approve" || action === "reschedule") await validateSlot(date, time);
  if (action === "complete" && (date > dayAt() || (date === dayAt() && time > clock.format(new Date())))) {
    fail(409, "This tour has not started yet");
  }
  let updated;
  try {
    updated = await TourBooking.findOneAndUpdate({ _id: booking._id, __v: booking.__v },
      { $set: { status: transitions[action], date, time }, $inc: { __v: 1 } }, { returnDocument: "after" });
  } catch (error) {
    if (error.code === 11000) fail(409, "Another tour already occupies this time");
    throw error;
  }
  if (!updated) fail(409, "The booking changed. Refresh and try again.");
  publish(["tours"]);
  await notify("tourStatus", updated);
  res.json(updated);
};
