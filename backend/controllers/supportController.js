const { publish } = require("../services/events");
const { randomUUID } = require("node:crypto");
const mongoose = require("mongoose");
const { Feedback, SupportTicket } = require("../models");
const { fail, id, integer, paginated, search, text } = require("../utils/validation");
const { record } = require("../services/notifications");

const owner = (req) => req.user.role === "admin";
const scope = (req) => owner(req) ? {} : { userId: req.user._id };
function choice(model, key, value) {
  if (!model.schema.path(key).enumValues.includes(value)) fail(400, "Invalid " + key);
  return value;
}
function list(model, keys, sort) {
  return async (req, res) => {
    const filter = scope(req);
    for (const key of keys) if (req.query[key] !== undefined) filter[key] = choice(model, key, req.query[key]);
    if (req.query.q) {
      const regex = search(req.query.q);
      filter.$or = [{ subject: regex }];
      if (model === SupportTicket) filter.$or.push({ reference: regex });
    }
    const result = await paginated(model, filter, req.query, sort, owner(req) ? { path: "userId", select: "name" } : null);
    for (const item of result.items) {
      if (owner(req) && item.userId) item.userId = { _id: item.userId._id, name: item.userId.name };
      delete item.replies;
    }
    publish(["feedback", "notifications"], result.userId);
  res.json(result);
  };
}
exports.feedback = list(Feedback, ["status", "category"], { createdAt: -1, _id: -1 });
exports.tickets = list(SupportTicket, ["status", "category", "priority"], { updatedAt: -1, _id: -1 });
exports.submitFeedback = async (req, res) => {
  const { category, subject, message, rating } = req.body;
  const entry = await Feedback.create({ userId: req.user._id, category: choice(Feedback, "category", category),
    subject: text(subject, "Subject", 120), message: text(message, "Message", 2000),
    rating: rating === undefined ? undefined : integer(rating, "Rating", 1, 5) });
  publish(["feedback"], entry.userId);
  res.status(201).json(entry);
};
exports.review = async (req, res) => {
  const status = choice(Feedback, "status", req.body.status);
  const response = text(req.body.response, "Response", 2000, true);
  const key = id(req.params.id);
  const result = await mongoose.connection.transaction(async (session) => {
    const entry = await Feedback.findByIdAndUpdate(key, { status, ...(response && { response }) },
      { returnDocument: "after", session });
    if (!entry) fail(404, "Feedback not found");
    await record(entry.userId, "feedback:" + randomUUID(), "feedback", "Feedback " + status, entry.subject, session);
    return entry;
  });
  res.json(result);
};
exports.createTicket = async (req, res) => {
  const { category, subject, description, priority = "normal" } = req.body;
  const ticket = await SupportTicket.create({ userId: req.user._id, reference: "GP-" + randomUUID().toUpperCase(),
    category: choice(SupportTicket, "category", category), priority: choice(SupportTicket, "priority", priority),
    subject: text(subject, "Subject", 120), description: text(description, "Description", 2000) });
  publish(["support"], ticket.userId);
  res.status(201).json(ticket);
};
exports.ticket = async (req, res) => {
  const ticket = await SupportTicket.findOne({ _id: id(req.params.id), ...scope(req) }).lean();
  if (!ticket) fail(404, "Ticket not found");
  res.json(ticket);
};
exports.updateTicket = async (req, res) => {
  const status = owner(req) && req.body.status !== undefined ? choice(SupportTicket, "status", req.body.status) : null;
  if (!owner(req) && req.body.status !== undefined) fail(403, "Owner access required to change status");
  const message = text(req.body.message, "Reply", 2000, Boolean(status));
  const filter = { _id: id(req.params.id), ...scope(req) };
  if (message) filter["replies.199"] = { $exists: false };
  if (message && !owner(req)) filter.status = { $in: ["open", "in-progress"] };
  const update = {};
  if (status) update.$set = { status };
  if (message) update.$push = { replies: { author: owner(req) ? "owner" : "member", message } };
  const ticket = await mongoose.connection.transaction(async (session) => {
    const result = await SupportTicket.findOneAndUpdate(filter, update, { returnDocument: "after", session, runValidators: true });
    if (!result) {
      if (!await SupportTicket.exists({ _id: filter._id, ...scope(req) }).session(session)) fail(404, "Ticket not found");
      fail(409, "This ticket is closed to replies or has reached 200 replies");
    }
    if (owner(req)) await record(result.userId, "support:" + randomUUID(), "support",
      message ? "New support reply" : "Support status: " + status, result.subject, session);
    return result;
  });
  publish(owner(req) ? ["support", "notifications"] : ["support"], ticket.userId);
  res.json(ticket);
};
