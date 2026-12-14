const { User, Attendance, Membership, Payment, PersonalTraining } = require("../models");
const users = require("./userController");
const { dayAt, shiftDay, activeAt, membershipStatus } = require("../utils/dates");
const { timezone } = require("../utils/config");
const validate = require("../utils/validation");

exports.members = async (req, res) => {
  const filter = { role: "user" };
  if (req.query.q) {
    const pattern = validate.search(req.query.q);
    filter.$or = [{ name: pattern }, { email: pattern }];
  }
  if (req.query.status === "active" || req.query.status === "inactive") filter.active = req.query.status === "active";
  const result = await validate.paginated(User, filter, req.query, { createdAt: -1, _id: -1 });
  const memberships = await Membership.find({ userId: { $in: result.items.map((user) => user._id) }, startsAt: { $lte: new Date() } })
    .select("userId planName startsAt expiresAt revokedAt").sort({ expiresAt: -1 }).lean();
  const byUser = new Map();
  for (const row of memberships) {
    const key = String(row.userId);
    if (!byUser.has(key)) byUser.set(key, row);
  }
  res.json({ ...result, items: result.items.map((user) => {
    const membership = byUser.get(String(user._id));
    return { ...users.profile(user), membership, membershipStatus: membershipStatus(membership) };
  }) });
};

exports.addMember = async (req, res) => res.status(201).json(users.profile(await users.addMember(req.body)));

exports.member = async (req, res) => {
  const user = await User.findOne({ _id: validate.id(req.params.id), role: "user" }).select("+photoKey");
  if (!user) validate.fail(404, "Member not found");
  const [overview, attendance, payments, trainings] = await Promise.all([
    users.memberOverview(user),
    validate.paginated(Attendance, { userId: user._id }, { page: req.query.attendancePage }, { checkedInAt: -1, _id: -1 }),
    validate.paginated(Payment, { userId: user._id }, { page: req.query.paymentPage }, { createdAt: -1, _id: -1 }),
    validate.paginated(PersonalTraining, { userId: user._id }, { page: req.query.trainingPage }, { createdAt: -1, _id: -1 }, { path: "trainerId", select: "name specialization imageUrl active" }),
  ]);
  res.json({ ...overview, attendance, paymentHistory: payments, trainingHistory: trainings });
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
    if (!["pending", "paid", "failed", "cancelled"].includes(req.query.status)) validate.fail(400, "Unknown payment status");
    filter.status = req.query.status;
  }
  if (req.query.q) {
    const pattern = validate.search(req.query.q);
    const ids = await User.find({ role: "user", $or: [{ name: pattern }, { email: pattern }] }).distinct("_id");
    filter.$or = [{ userId: { $in: ids } }, { orderId: pattern }, { transactionId: pattern }, { planName: pattern }];
  }
  res.json(await validate.paginated(Payment, filter, req.query, { createdAt: -1, _id: -1 }, { path: "userId", select: "name email" }));
};

exports.dashboard = async (req, res) => {
  const now = new Date();
  const today = dayAt(now);
  const since = shiftDay(today, -6);
  const lastSixMonths = Array.from({ length: 6 }, (_, index) => {
    const anchor = new Date(today.slice(0, 7) + "-01T00:00:00Z");
    anchor.setUTCMonth(anchor.getUTCMonth() - 5 + index);
    return anchor.toISOString().slice(0, 7);
  });
  const monthKey = { $dateToString: { format: "%Y-%m", date: "$paidAt", timezone } };
  const [totalMembers, membershipStats, attendanceToday, revenueStats, attendanceTrend, recentMembers, recentCheckIns, recentPayments] =
    await Promise.all([
      User.countDocuments({ role: "user" }),
      Membership.aggregate([
        { $match: { startsAt: { $lte: now } } },
        { $sort: { expiresAt: -1, _id: -1 } },
        { $group: { _id: "$userId", membership: { $first: "$$ROOT" } } },
        { $lookup: { from: User.collection.name, localField: "_id", foreignField: "_id", as: "member" } },
        { $match: { "member.active": true } },
        { $facet: {
          active: [{ $match: { "membership.revokedAt": null, "membership.expiresAt": activeAt(now).expiresAt } }, { $count: "count" }],
          expired: [{ $match: { "membership.expiresAt": { $lte: now } } }, { $count: "count" }],
          distribution: [
            { $match: { "membership.revokedAt": null, "membership.expiresAt": { $gt: now } } },
            { $group: { _id: "$membership.planId", count: { $sum: 1 }, label: { $first: "$membership.planName" } } },
            { $sort: { count: -1, _id: 1 } },
          ],
        } },
      ]),
      Attendance.countDocuments({ attendanceDate: today }),
      Payment.aggregate([
        { $match: { status: "paid" } },
        { $facet: {
          total: [{ $group: { _id: null, sum: { $sum: "$amountPaise" } } }],
          trend: [
            { $match: { paidAt: { $gte: new Date(lastSixMonths[0] + "-01T00:00:00+14:00") } } },
            { $group: { _id: monthKey, value: { $sum: "$amountPaise" } } },
          ],
        } },
      ]),
      Attendance.aggregate([
        { $match: { attendanceDate: { $gte: since, $lte: today } } },
        { $group: { _id: "$attendanceDate", value: { $sum: 1 } } },
      ]),
      User.find({ role: "user" }).select("name email active createdAt").sort({ createdAt: -1 }).limit(5).lean(),
      Attendance.find({}).populate("userId", "name").sort({ checkedInAt: -1 }).limit(5).lean(),
      Payment.find({}).populate("userId", "name").sort({ createdAt: -1 }).limit(5).lean(),
    ]);
  const memberships = membershipStats[0];
  const revenue = revenueStats[0];
  res.json({
    today, timezone, totalMembers, attendanceToday, activeMembers: memberships.active[0]?.count || 0,
    expiredMembers: memberships.expired[0]?.count || 0, revenuePaise: revenue.total[0]?.sum || 0,
    distribution: memberships.distribution, recentMembers, recentCheckIns, recentPayments,
    revenueTrend: lastSixMonths.map((label) => ({ label, value: revenue.trend.find((row) => row._id === label)?.value || 0 })),
    attendanceTrend: Array.from({ length: 7 }, (_, i) => {
      const label = shiftDay(since, i);
      return { label, value: attendanceTrend.find((row) => row._id === label)?.value || 0 };
    }),
  });
};

exports.membershipHistory = async (req, res) => {
  const userId = validate.id(req.params.id);
  if (!await User.exists({ _id: userId, role: "user" })) validate.fail(404, "Member not found");
  res.json(await require("../services/membershipService").history(userId, req.query));
};
