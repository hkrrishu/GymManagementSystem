const { MembershipPlan, Membership } = require("../models");
const { membershipStatus } = require("../utils/dates");
const validate = require("../utils/validation");

function fields(body) {
  if (body.benefits !== undefined && (!Array.isArray(body.benefits) || body.benefits.length > 12)) {
    validate.fail(400, "Provide up to 12 benefits as an array of strings");
  }
  return {
    benefits: (body.benefits || []).map((benefit) => validate.text(benefit, "Benefit", 160)),
    name: validate.text(body.name, "Plan name", 80),
    description: validate.text(body.description, "Description", 500),
    pricePaise: validate.integer(body.pricePaise, "Price in paise", 100, 100000000),
    durationDays: validate.integer(body.durationDays, "Duration", 1, 3650),
    active: validate.active(body.active),
  };
}

exports.list = async (req, res) =>
  res.json(await validate.paginated(MembershipPlan, { active: true }, req.query, { pricePaise: 1, _id: 1 }));
exports.all = async (req, res) =>
  res.json(await validate.paginated(MembershipPlan, {}, req.query, { createdAt: -1, _id: -1 }));
exports.create = async (req, res) => res.status(201).json(await MembershipPlan.create(fields(req.body)));
exports.update = async (req, res) => {
  const plan = await MembershipPlan.findByIdAndUpdate(validate.id(req.params.id), fields(req.body), { runValidators: true, returnDocument: "after" });
  if (!plan) validate.fail(404, "Plan not found");
  res.json(plan);
};
exports.members = async (req, res) => {
  const planId = validate.id(req.params.id);
  if (!await MembershipPlan.exists({ _id: planId })) validate.fail(404, "Plan not found");
  const result = await validate.paginated(Membership, { planId }, req.query, { expiresAt: -1, _id: -1 }, { path: "userId", select: "name email active" });
  res.json({ ...result, items: result.items.map((row) => ({ ...row, status: membershipStatus(row) })) });
};
