const mongoose = require("mongoose");
const { Trainer, PersonalTraining, Membership } = require("../models");
const training = require("../services/trainingService");
const { refreshExpiredTraining } = require("./paymentController");
const { publish } = require("../services/events");
const { activeAt, dayAt } = require("../utils/dates");
const { timezone } = require("../utils/config");
const validate = require("../utils/validation");

function fields(body) {
  return {
    name: validate.text(body.name, "Trainer name", 80),
    specialization: validate.text(body.specialization, "Specialization", 120),
    bio: validate.text(body.bio, "Bio", 650),
    imageUrl: validate.imageUrl(body.imageUrl),
    pricePaise: validate.integer(body.pricePaise, "Monthly price in paise", 100, 100000000),
    active: validate.active(body.active),
    ...(body.experienceYears !== undefined && { experienceYears: validate.integer(body.experienceYears, "Years of experience", 0, 80) }),
    ...(body.certifications !== undefined && { certifications: certifications(body.certifications) }),
  };
}

function certifications(values) {
  if (!Array.isArray(values) || values.length > 12) validate.fail(400, "Enter up to 12 certifications");
  return values.map((value) => validate.text(value, "Certification", 120));
}

async function availability(trainers, now, hours) {
  const openingHours = hours ?? (await training.gymSchedule(now))?.hours ?? [];
  const holds = await PersonalTraining.find({
    trainerId: { $in: trainers.map((row) => row._id) }, ...training.held(now),
  }).select("trainerId slotId status startsAt expiresAt").lean();
  return trainers.map((row) => {
    const relevant = holds.filter((hold) => String(hold.trainerId) === String(row._id));
    const assigned = relevant.filter((hold) => hold.status === "purchased" && hold.startsAt <= now);
    const slots = (row.slots || []).map((slot) => {
      const occupying = relevant.filter((hold) => String(hold.slotId) === String(slot._id));
      const open = training.withinHours(slot.start, row.workingDays || [], openingHours);
      const status = occupying.some((hold) => hold.status === "purchased") ? "booked" :
        occupying.length ? "reserved" : slot.active && row.active && open ? "available" : "disabled";
      return { ...slot, status };
    });
    return { ...row, workingDays: row.workingDays || [], slots,
      assignedMembers: assigned.length, availableSlots: slots.filter((slot) => slot.status === "available").length };
  });
}

async function list(req, res, owner = false) {
  const data = await validate.paginated(Trainer, owner ? {} : { active: true }, req.query, { name: 1, _id: 1 });
  if (owner && data.items.length) await refreshExpiredTraining({ trainerId: { $in: data.items.map((row) => row._id) } });
  const now = new Date();
  const [items, counts] = await Promise.all([availability(data.items, now), owner && queueCounts(now)]);
  res.json({ ...data, items, ...(owner && counts), timezone });
}

exports.list = (req, res) => list(req, res);
exports.all = (req, res) => list(req, res, true);

exports.create = async (req, res) => {
  const row = await Trainer.create(fields(req.body));
  publish(["training"], null, { global: true });
  res.status(201).json(row);
};

exports.update = async (req, res) => {
  const trainer = await Trainer.findByIdAndUpdate(validate.id(req.params.id), fields(req.body), { runValidators: true, returnDocument: "after" });
  if (!trainer) validate.fail(404, "Trainer not found");
  publish(["training"], null, { global: true });
  res.json(trainer);
};

exports.scheduleOptions = async (req, res) => {
  const trainer = await Trainer.findById(validate.id(req.params.id)).lean();
  if (!trainer) validate.fail(404, "Trainer not found");
  const now = new Date();
  const schedule = await training.gymSchedule(now, null, true);
  const hours = schedule?.hours || [];
  const [row] = await availability([trainer], now, hours);
  const existing = new Map(row.slots.map((slot) => [slot.start, slot]));
  const starts = new Set([...training.slotStarts(hours), ...existing.keys()]);
  res.json({
    workingDays: row.workingDays, openingDays: hours.map((hour) => hour.weekday),
    effectiveFrom: schedule?.starts, today: dayAt(now), timezone,
    slots: [...starts].sort().map((start) => ({ start, active: false, ...existing.get(start), days: training.slotDays(start, hours) })),
  });
};

exports.schedule = async (req, res) => {
  const id = validate.id(req.params.id);
  const { workingDays: days, slots } = req.body;
  if (!Array.isArray(days) || days.length > 7 || new Set(days).size !== days.length ||
    days.some((day) => !Number.isInteger(day) || day < 0 || day > 6)) validate.fail(400, "Select valid working days");
  if (!Array.isArray(slots) || slots.length > 24) validate.fail(400, "Configure up to 24 training slots");
  const workingDays = [...days].sort((a, b) => (a + 6) % 7 - (b + 6) % 7);
  const schedule = slots.map((slot) => {
    if (!slot || typeof slot.start !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.start) || training.minutes(slot.start) > 1380) {
      validate.fail(400, "Use a start time between 00:00 and 23:00 for each one-hour slot");
    }
    return { ...(slot._id && { _id: validate.id(slot._id) }), start: slot.start, active: validate.active(slot.active) };
  }).sort((a, b) => a.start.localeCompare(b.start));
  if (!workingDays.length && schedule.some((slot) => slot.active)) validate.fail(400, "Select working days for the active slots");
  if (new Set(schedule.map((slot) => slot.start)).size !== schedule.length) validate.fail(400, "Training slot times must be unique");
  const row = await mongoose.connection.transaction(async (session) => {
    const trainer = await training.lockTrainer(id, session);
    if (!trainer) validate.fail(404, "Trainer not found");
    const supplied = schedule.map((slot) => slot._id).filter(Boolean);
    if (new Set(supplied).size !== supplied.length || supplied.some((slot) => !trainer.slots.id(slot))) validate.fail(400, "Unknown training slot");
    const now = new Date();
    const occupied = await PersonalTraining.find({ trainerId: id, ...training.held(now) }).distinct("slotId").session(session);
    const protectedIds = new Set(occupied.map(String));
    const slotsById = new Map(schedule.map((slot) => [slot._id, slot]));
    if (occupied.length && (trainer.workingDays.join() !== workingDays.join() || occupied.some((slotId) => {
      const next = slotsById.get(String(slotId));
      const previous = trainer.slots.id(slotId);
      return !next || next.start !== previous?.start || next.active !== previous.active;
    }))) {
      validate.fail(409, "Working days and booked or reserved slots cannot change while occupied");
    }
    const hours = (await training.gymSchedule(now, session, true))?.hours || [];
    const openDays = new Set(hours.map((hour) => hour.weekday));
    const starts = training.slotStarts(hours);
    if (!occupied.length && workingDays.some((day) => !openDays.has(day))) validate.fail(400, "Choose working days when the gym is open");
    const enabled = schedule.filter((slot) => slot.active || protectedIds.has(slot._id));
    if (enabled.some((slot, index) => index && training.minutes(slot.start) - training.minutes(enabled[index - 1].start) < 60)) {
      validate.fail(400, "Enabled training slots cannot overlap");
    }
    for (const slot of enabled) {
      if (protectedIds.has(slot._id)) continue;
      const existing = trainer.slots.id(slot._id);
      if ((!starts.has(slot.start) && existing?.start !== slot.start) || !training.withinHours(slot.start, workingDays, hours)) {
        validate.fail(400, "Choose one-hour slots within gym opening hours on every selected day");
      }
    }
    trainer.set({ workingDays, slots: schedule });
    return trainer.save({ session });
  });
  publish(["training"], null, { global: true });
  res.json(row);
};

exports.slots = async (req, res) => {
  const trainerId = validate.id(req.params.id);
  await refreshExpiredTraining({ trainerId });
  const trainer = await Trainer.findOne({ _id: trainerId, active: true }).lean();
  if (!trainer) validate.fail(404, "This trainer is unavailable");
  const [row] = await availability([trainer], new Date());
  res.json({ ...row, timezone });
};

exports.requestTraining = async (req, res) => {
  const trainerId = validate.id(req.params.id);
  const slotId = validate.id(req.body.slotId);
  await refreshExpiredTraining({ trainerId });
  res.status(201).json({ request: await training.request(req.user._id, trainerId, slotId) });
};

exports.cancel = async (req, res) => {
  await refreshExpiredTraining({ userId: req.user._id });
  await training.cancel(req.user._id, validate.id(req.params.id));
  res.json({ status: "cancelled" });
};

exports.mine = async (req, res) => {
  const userId = req.user._id;
  await refreshExpiredTraining({ userId });
  const now = new Date();
  const [items, current, eligible] = await Promise.all([
    PersonalTraining.find({ userId }).sort({ createdAt: -1 }).limit(10).lean(),
    PersonalTraining.find({ userId, ...training.activeTraining(now) }).sort({ startsAt: 1 }).lean(),
    Membership.exists({ userId, ...activeAt(now) }),
  ]);
  const rows = new Map([...current, ...items].map((row) => [String(row._id), training.view(row, now)]));
  res.json({ items: [...rows.values()], eligible: Boolean(eligible), terms: training.terms,
    timezone, serverNow: now, durationDays: training.durationDays });
};

const cashQueue = (now) => ({ status: "approved", paymentMethod: "cash", openPaymentId: { $ne: null }, reservedUntil: { $gt: now } });

async function queueCounts(now) {
  const [pendingRequests, pendingCash] = await Promise.all([
    PersonalTraining.countDocuments({ status: "pending" }),
    PersonalTraining.countDocuments(cashQueue(now)),
  ]);
  return { pendingRequests, pendingCash };
}

exports.queue = async (req, res) => {
  const now = new Date();
  const filter = req.query.status === "cash" ? cashQueue(now) : req.query.status === "active" ?
    training.activeTraining(now) : { status: "pending" };
  const [data, counts] = await Promise.all([
    validate.paginated(PersonalTraining, filter, req.query, { createdAt: 1, _id: 1 }, { path: "userId", select: "name email active" }),
    queueCounts(now),
  ]);
  const memberships = await Membership.find({ userId: { $in: data.items.map((row) => row.userId?._id).filter(Boolean) }, ...activeAt(now) }).distinct("userId");
  const active = new Set(memberships.map(String));
  res.json({ ...data, ...counts, timezone, items: data.items.map((row) => ({
    ...training.view(row, now), gymActive: Boolean(row.userId?.active && active.has(String(row.userId._id))),
  })) });
};

exports.approve = async (req, res) => {
  const id = validate.id(req.params.id);
  const request = await PersonalTraining.findById(id).select("trainerId");
  if (request) await refreshExpiredTraining({ trainerId: request.trainerId });
  res.json(await training.decide(id, true));
};
exports.reject = async (req, res) => res.json(await training.decide(validate.id(req.params.id), false));

exports.members = async (req, res) => {
  const trainerId = validate.id(req.params.id);
  if (!await Trainer.exists({ _id: trainerId })) validate.fail(404, "Trainer not found");
  const now = new Date();
  const result = await validate.paginated(PersonalTraining, { trainerId, ...training.activeTraining(now) }, req.query,
    { expiresAt: 1, _id: 1 }, { path: "userId", select: "name email active" });
  res.json({ ...result, items: result.items.map((row) => training.view(row, now)), timezone });
};
