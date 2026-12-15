const { User, Attendance, Membership, Payment, PersonalTraining } = require("../models");
const users = require("./userController");
const training = require("../services/trainingService");
const { dayAt, activeAt, membershipStatus, renewalWindowMs } = require("../utils/dates");
const { timezone } = require("../utils/config");
const validate = require("../utils/validation");
const { paymentRows, paymentHistory, pendingCash, statuses } = require("../services/financeService");

function memberSearch(q) {
  const pattern = validate.search(q);
  return [{ name: pattern }, { email: pattern }];
}

exports.members = async (req, res) => {
  const filter = { role: "user" };
  if (req.query.q) filter.$or = memberSearch(req.query.q);
  if (req.query.status === "active" || req.query.status === "inactive") filter.active = req.query.status === "active";
  const now = new Date();
  const { page, limit } = validate.paging(req.query);
  const membershipFilter = req.query.membership === "active"
    ? { active: true, "membership.expiresAt": { $gt: now }, "membership.revokedAt": null }
    : req.query.membership === "expired"
      ? { active: true, "membership.expiresAt": { $lte: now }, "membership.revokedAt": null } : {};
  const [results, pendingCashCount] = await Promise.all([
    User.aggregate([
      { $match: filter },
      { $lookup: { from: Membership.collection.name, localField: "_id", foreignField: "userId", as: "membership", pipeline: [
        { $match: { startsAt: { $lte: now } } }, { $sort: { expiresAt: -1, _id: -1 } }, { $limit: 1 },
        { $project: { userId: 1, planName: 1, startsAt: 1, expiresAt: 1, revokedAt: 1 } },
      ] } },
      { $set: { membership: { $first: "$membership" } } },
      { $match: membershipFilter },
      { $facet: {
        items: [{ $sort: { createdAt: -1, _id: -1 } }, { $skip: (page - 1) * limit }, { $limit: limit },
          { $project: { name: 1, email: 1, phone: 1, role: 1, active: 1, createdAt: 1, photoKey: 1, membership: 1 } }],
        total: [{ $count: "count" }],
      } },
    ]),
    Payment.countDocuments(pendingCash),
  ]);
  const [result] = results;
  res.json({ page, limit, total: result.total[0]?.count || 0, pendingCashCount, items: result.items.map((user) => ({
    ...users.profile(user), membership: user.membership, membershipStatus: membershipStatus(user.membership, now),
  })) });
};

exports.cashRequests = async (req, res) => {
  const filter = { ...pendingCash };
  if (req.query.q) filter.userId = { $in: await User.find({ role: "user", $or: memberSearch(req.query.q) }).distinct("_id") };
  const [result, globalCount] = await Promise.all([
    validate.paginated(Payment, filter, req.query, { createdAt: 1, _id: 1 }, { path: "userId", select: "name active +photoKey" }),
    req.query.q ? Payment.countDocuments(pendingCash) : null,
  ]);
  res.json({ ...result, today: dayAt(), pendingCashCount: globalCount ?? result.total, items: result.items.map((row) => ({
    _id: row._id, memberName: row.memberName, planName: row.planName, amountPaise: row.amountPaise, createdAt: row.createdAt,
    userId: row.userId && { _id: row.userId._id, name: row.userId.name, active: row.userId.active, photoUrl: users.profile(row.userId).photoUrl },
  })) });
};

exports.addMember = async (req, res) => res.status(201).json(users.profile(await users.addMember(req.body)));

exports.member = async (req, res) => {
  const user = await User.findOne({ _id: validate.id(req.params.id), role: "user" }).select("+photoKey");
  if (!user) validate.fail(404, "Member not found");
  const [overview, attendance, payments, trainings] = await Promise.all([
    users.memberOverview(user),
    validate.paginated(Attendance, { userId: user._id }, { page: req.query.attendancePage }, { checkedInAt: -1, _id: -1 }),
    paymentHistory({ page: req.query.paymentPage }, { userId: user._id }),
    validate.paginated(PersonalTraining, { userId: user._id }, { page: req.query.trainingPage }, { createdAt: -1, _id: -1 }, { path: "trainerId", select: "name specialization imageUrl active" }),
  ]);
  res.json({ ...overview, attendance, paymentHistory: payments,
    trainingHistory: { ...trainings, items: trainings.items.map((row) => training.view(row)) } });
};

exports.editMember = async (req, res) => {
  const filter = { _id: validate.id(req.params.id), role: "user" };
  const update = users.fields(req.body);
  if (req.body.active !== undefined) {
    update.active = validate.active(req.body.active);
    if (!update.active) update.$inc = { sessionVersion: 1 };
  }
  const user = await User.findOneAndUpdate(filter, update, { runValidators: true, returnDocument: "after" });
  if (!user) validate.fail(404, "Member not found");
  res.json(users.profile(user));
};

exports.deactivateMember = async (req, res) => {
  const user = await User.findOneAndUpdate({ _id: validate.id(req.params.id), role: "user" }, { active: false, $inc: { sessionVersion: 1 } });
  if (!user) validate.fail(404, "Member not found");
  res.json({ success: true });
};

exports.payments = async (req, res) => {
  const filter = {};
  if (req.query.status) {
    if (!statuses.includes(req.query.status)) validate.fail(400, "Unknown payment status");
    filter.status = req.query.status;
  }
  if (req.query.q) {
    const pattern = validate.search(req.query.q);
    const ids = await User.find({ role: "user", $or: [{ name: pattern }, { email: pattern }] }).distinct("_id");
    filter.$or = [{ userId: { $in: ids } }, { orderId: pattern }, { reference: pattern }, { planName: pattern }];
  }
  res.json(await paymentHistory(req.query, {}, [{ $match: filter }]));
};

exports.dashboard = async (req, res) => {
  const now = new Date();
  const today = dayAt(now);
  const activeMembership = { "membership.revokedAt": null, "membership.expiresAt": activeAt(now).expiresAt };
  const expiringMembership = { ...activeMembership, "membership.expiresAt": { $gt: now, $lte: new Date(+now + renewalWindowMs) } };
  const [totalMembers, [memberships], attendanceToday, [revenue], pendingCashCount, recentMembers, recentCheckIns, recentPayments] =
    await Promise.all([
      User.countDocuments({ role: "user" }),
      Membership.aggregate([
        { $match: { startsAt: { $lte: now } } },
        { $sort: { expiresAt: -1, _id: -1 } },
        { $group: { _id: "$userId", membership: { $first: "$$ROOT" } } },
        { $lookup: { from: User.collection.name, localField: "_id", foreignField: "_id", as: "member" } },
        { $match: { "member.active": true } },
        { $facet: {
          active: [{ $match: activeMembership }, { $count: "count" }],
          expired: [{ $match: { "membership.revokedAt": null, "membership.expiresAt": { $lte: now } } }, { $count: "count" }],
          expiringSoon: [{ $match: expiringMembership }, { $count: "count" }],
          distribution: [
            { $match: activeMembership },
            { $group: { _id: "$membership.planId", count: { $sum: 1 }, label: { $first: "$membership.planName" } } },
            { $sort: { count: -1, _id: 1 } },
          ],
          upcoming: [
            { $match: expiringMembership },
            { $sort: { "membership.expiresAt": 1, _id: 1 } }, { $limit: 5 },
            { $project: { name: { $first: "$member.name" }, planName: "$membership.planName", expiresAt: "$membership.expiresAt" } },
          ],
        } },
      ]),
      Attendance.countDocuments({ attendanceDate: today }),
      Payment.aggregate([
        ...paymentRows({ payments: { status: "paid" }, adjustments: true }),
        { $group: { _id: null, total: { $sum: "$amountPaise" }, today: { $sum: { $cond: [
          { $eq: [{ $dateToString: { date: "$date", format: "%Y-%m-%d", timezone } }, today] }, "$amountPaise", 0,
        ] } } } },
      ]),
      Payment.countDocuments(pendingCash),
      User.find({ role: "user" }).select("name createdAt").sort({ createdAt: -1 }).limit(5).lean(),
      Attendance.find({}).populate("userId", "name").sort({ checkedInAt: -1 }).limit(5).lean(),
      paymentHistory({ limit: 5 }, {}, [{ $match: { status: "paid" } }]),
    ]);
  res.json({
    today, timezone, totalMembers, attendanceToday, activeMembers: memberships.active[0]?.count || 0,
    expiredMembers: memberships.expired[0]?.count || 0, revenuePaise: revenue?.total || 0, todayRevenuePaise: revenue?.today || 0,
    pendingCashCount, expiringSoon: memberships.expiringSoon[0]?.count || 0,
    upcomingExpirations: memberships.upcoming, distribution: memberships.distribution,
    recentMembers, recentCheckIns, recentPayments: recentPayments.items,
  });
};

exports.membershipHistory = async (req, res) => {
  const userId = validate.id(req.params.id);
  if (!await User.exists({ _id: userId, role: "user" })) validate.fail(404, "Member not found");
  res.json(await require("../services/membershipService").history(userId, req.query));
};
