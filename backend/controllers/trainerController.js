const { Trainer, PersonalTraining } = require("../models");
const validate = require("../utils/validation");

function fields(body) {
  return {
    name: validate.text(body.name, "Trainer name", 80),
    specialization: validate.text(body.specialization, "Specialization", 120),
    bio: validate.text(body.bio, "Bio", 650),
    imageUrl: validate.imageUrl(body.imageUrl),
    pricePaise: validate.integer(body.pricePaise, "Charge in paise", 100, 100000000),
    active: validate.active(body.active),
  };
}

exports.list = async (req, res) =>
  res.json(await validate.paginated(Trainer, { active: true }, req.query, { name: 1, _id: 1 }));
exports.all = async (req, res) =>
  res.json(await validate.paginated(Trainer, {}, req.query, { name: 1, _id: 1 }));
exports.create = async (req, res) => res.status(201).json(await Trainer.create(fields(req.body)));
exports.update = async (req, res) => {
  const trainer = await Trainer.findByIdAndUpdate(validate.id(req.params.id), fields(req.body), { runValidators: true, returnDocument: "after" });
  if (!trainer) validate.fail(404, "Trainer not found");
  res.json(trainer);
};

exports.requestTraining = async (req, res) => {
  const trainer = await Trainer.findOne({ _id: validate.id(req.params.id), active: true }).lean();
  if (!trainer) validate.fail(404, "This trainer is unavailable");
  const filter = { userId: req.user._id, trainerId: trainer._id, status: "requested" };
  const update = { $setOnInsert: { ...filter, trainerName: trainer.name, pricePaise: trainer.pricePaise } };
  let request;
  try {
    request = await PersonalTraining.findOneAndUpdate(filter, update, { upsert: true, returnDocument: "after", runValidators: true });
  } catch (error) {
    if (error.code !== 11000) throw error;
    request = await PersonalTraining.findOne(filter);
  }
  res.json({ request, message: "Training interest recorded. Checkout will open when training packages are finalized." });
};

exports.members = async (req, res) => {
  const trainerId = validate.id(req.params.id);
  if (!await Trainer.exists({ _id: trainerId })) validate.fail(404, "Trainer not found");
  res.json(await validate.paginated(PersonalTraining, { trainerId }, req.query, { createdAt: -1, _id: -1 }, { path: "userId", select: "name email active" }));
};
