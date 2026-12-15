const mongoose = require("mongoose");
const { Trainer, PersonalTraining, Membership, Payment, User, GymOperation } = require("../models");
const { dayAt, dayMs, renewalWindowMs, activeAt } = require("../utils/dates");
const { fail } = require("../utils/validation");
const { lockMemberships } = require("./membershipService");
const notices = require("./notifications");
const { publish } = require("./events");

const durationDays = 30;
const terms = "Personal training payments are non-refundable, except where required by law.";
const same = (a, b) => String(a) === String(b);
const activeTraining = (now) => ({ status: "purchased", expiresAt: { $gt: now } });
const held = (now) => ({ $or: [
  activeTraining(now),
  { status: "approved", $or: [
    { reservedUntil: { $gt: now } },
    { paymentMethod: "cashfree", openPaymentId: { $ne: null } },
  ] },
] });

const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
const timeAt = (value) => String(Math.floor(value / 60)).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");

async function gymSchedule(now, session, includeUpcoming = false) {
  const today = dayAt(now);
  const schedule = await GymOperation.findOne({ kind: "schedule", starts: { $lte: today } })
    .sort({ starts: -1 }).select("starts hours").session(session || null).lean();
  if (schedule || !includeUpcoming) return schedule;
  return GymOperation.findOne({ kind: "schedule", starts: { $gt: today } })
    .sort({ starts: 1 }).select("starts hours").session(session || null).lean();
}

function slotDays(start, hours) {
  const minute = minutes(start);
  return hours.filter((row) => minute >= minutes(row.opens) && minute + 60 <= minutes(row.closes)).map((row) => row.weekday);
}

function slotStarts(hours) {
  const starts = new Set();
  for (const row of hours) {
    for (let minute = minutes(row.opens); minute + 60 <= minutes(row.closes); minute += 60) starts.add(timeAt(minute));
  }
  return starts;
}

function withinHours(start, days, hours) {
  const eligible = new Set(slotDays(start, hours));
  return days.length > 0 && days.every((day) => eligible.has(day));
}

const events = {
  requested: ["trainingRequested", "Training request received"],
  approved: ["trainingApproved", "Training request approved"],
  rejected: ["trainingRejected", "Training request rejected"],
};

function view(row, now = new Date()) {
  let status = row.status;
  if (status === "purchased") status = !row.expiresAt || row.expiresAt <= now ? "expired" : row.startsAt > now ? "upcoming" : "active";
  if (status === "approved") {
    if (row.reservedUntil <= now) status = row.paymentMethod === "cashfree" && row.openPaymentId ? "processing" : "expired";
    else if (row.paymentMethod === "cash" && row.openPaymentId) status = "cash-pending";
  }
  return { ...row, status };
}

function lockTrainer(trainerId, session) {
  return Trainer.findOneAndUpdate({ _id: trainerId }, { $inc: { bookingVersion: 1 } }, { session, timestamps: false });
}

async function ensureGym(userId, now, session) {
  if (!await User.exists({ _id: userId, role: "user", active: true }).session(session) ||
    !await Membership.exists({ userId, ...activeAt(now) }).session(session)) {
    fail(409, "An active gym membership is required for personal training");
  }
}

async function renewable(userId, trainerId, slotId, now, session) {
  const active = await PersonalTraining.findOne({ userId, ...activeTraining(now) }).sort({ expiresAt: -1 }).session(session);
  if (!active) return;
  if (!same(active.trainerId, trainerId) || !same(active.slotId, slotId)) fail(409, "You already have a personal training assignment");
  if (active.startsAt > now || +active.expiresAt - +now > renewalWindowMs) fail(409, "Training renewal opens seven days before expiry");
  return active;
}

async function available(trainerId, slotId, now, session, previous) {
  if (await PersonalTraining.exists({ trainerId, slotId, ...held(now), ...(previous && { _id: { $ne: previous._id } }) }).session(session)) {
    fail(409, "This training slot is booked or reserved");
  }
}

async function announce(row, change) {
  publish(["training"], null, { global: true });
  if (!change) return;
  publish(["notifications"], row.userId, { owners: false });
  try {
    const user = await User.findById(row.userId);
    if (user) await notices.deliverOnce("training:" + row._id + ":" + change, events[change][0], user);
  } catch (error) { console.error("Training email:", error.name); }
}

async function request(userId, trainerId, slotId) {
  const row = await mongoose.connection.transaction(async (session) => {
    await lockMemberships(userId, session);
    const trainer = await lockTrainer(trainerId, session);
    const now = new Date();
    await ensureGym(userId, now, session);
    const slot = trainer?.slots.id(slotId);
    if (!trainer?.active || !slot?.active || !trainer.workingDays.length) fail(409, "This training slot is unavailable");
    const schedule = await gymSchedule(now, session);
    if (!withinHours(slot.start, trainer.workingDays, schedule?.hours || [])) fail(409, "This training slot is outside the gym’s opening hours");
    if (await PersonalTraining.exists({ userId, $or: [
      { status: "pending" },
      { status: "approved", $or: [
        { reservedUntil: { $gt: now } },
        { paymentMethod: "cashfree", openPaymentId: { $ne: null } },
      ] },
    ] }).session(session)) fail(409, "You already have an open training request");
    const previous = await renewable(userId, trainerId, slotId, now, session);
    await available(trainerId, slotId, now, session, previous);
    const booking = await new PersonalTraining({
      userId, trainerId, slotId, slotStart: slot.start, workingDays: trainer.workingDays,
      trainerName: trainer.name, pricePaise: trainer.pricePaise, specialization: trainer.specialization,
      imageUrl: trainer.imageUrl, renewalOf: previous?._id, status: "pending",
    }).save({ session });
    await notices.record(userId, "training:" + booking.id + ":requested", "training", events.requested[1], booking.trainerName, session);
    return booking;
  });
  await announce(row, "requested");
  return row;
}

async function decide(id, approve) {
  const filter = { _id: id, status: "pending" };
  const target = await PersonalTraining.findOne(filter).select("userId trainerId");
  if (!target) fail(409, "This training request is no longer pending");
  const change = approve ? "approved" : "rejected";
  const row = await mongoose.connection.transaction(async (session) => {
    await lockMemberships(target.userId, session);
    const trainer = await lockTrainer(target.trainerId, session);
    const booking = await PersonalTraining.findOne(filter).session(session);
    if (!booking) fail(409, "This training request is no longer pending");
    if (approve) {
      const now = new Date();
      await ensureGym(booking.userId, now, session);
      const slot = trainer?.slots.id(booking.slotId);
      if (!trainer?.active || !slot?.active || slot.start !== booking.slotStart ||
        trainer.workingDays.join() !== booking.workingDays.join()) fail(409, "The training schedule changed. Reject this request so the member can choose again.");
      const schedule = await gymSchedule(now, session);
      if (!withinHours(slot.start, trainer.workingDays, schedule?.hours || [])) fail(409, "This training slot is outside the gym’s opening hours");
      const previous = await renewable(booking.userId, booking.trainerId, booking.slotId, now, session);
      await available(booking.trainerId, booking.slotId, now, session, previous);
      booking.renewalOf = previous?._id;
      booking.reservedUntil = new Date(+now + dayMs);
    }
    booking.status = change;
    await booking.save({ session });
    await notices.record(booking.userId, "training:" + booking.id + ":" + change, "training", events[change][1], booking.trainerName, session);
    return booking;
  });
  await announce(row, change);
  return row;
}

async function cancel(userId, id) {
  const filter = { _id: id, userId, status: { $in: ["pending", "approved"] } };
  const target = await PersonalTraining.findOne(filter).select("trainerId");
  if (!target) fail(409, "This training request cannot be cancelled");
  await mongoose.connection.transaction(async (session) => {
    await lockMemberships(userId, session);
    await lockTrainer(target.trainerId, session);
    const row = await PersonalTraining.findOne(filter).session(session);
    if (!row || (row.openPaymentId && row.paymentMethod === "cashfree")) fail(409, "Check the online payment status before cancelling");
    if (row.openPaymentId) await Payment.updateOne({ _id: row.openPaymentId, checkoutOpen: true },
      { status: "cancelled", checkoutOpen: false }, { session });
    row.set({ status: "cancelled", openPaymentId: undefined, paymentOrderId: undefined, paymentMethod: undefined });
    await row.save({ session });
  });
  publish(["training"], null, { global: true });
  publish(["finance"], userId);
}

async function activate(payment, paidAt, session) {
  const row = await PersonalTraining.findOne({ _id: payment.trainingId, userId: payment.userId, status: "approved", openPaymentId: payment._id }).session(session);
  if (!row) fail(409, "Training payment no longer matches its reservation");
  await lockTrainer(row.trainerId, session);
  const previous = row.renewalOf && await PersonalTraining.findById(row.renewalOf).session(session);
  const startsAt = new Date(Math.max(+paidAt, previous ? +previous.expiresAt : 0));
  row.set({
    status: "purchased", paymentId: payment._id, openPaymentId: undefined,
    startsAt, expiresAt: new Date(+startsAt + durationDays * dayMs),
  });
  await row.save({ session });
  await notices.record(row.userId, "training:" + row.id + ":activated", "training", "Personal training confirmed", row.trainerName, session);
  return row.toObject();
}

async function clearCheckout(payment, session) {
  await PersonalTraining.updateOne({ _id: payment.trainingId, openPaymentId: payment._id },
    { $unset: { openPaymentId: 1, paymentOrderId: 1, paymentMethod: 1 } }, { session });
}

module.exports = { durationDays, terms, held, activeTraining, view, lockTrainer, ensureGym, request, decide, cancel, activate, clearCheckout,
  gymSchedule, slotDays, slotStarts, withinHours, minutes };
