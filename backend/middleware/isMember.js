const { fail } = require("../utils/validation");
module.exports = (req, res, next) => {
  if (req.user.role !== "user") fail(403, "Member access required");
  next();
};
