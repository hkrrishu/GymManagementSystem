const { fail } = require("../utils/validation");
module.exports = (req, res, next) => {
  if (req.user.role !== "admin") fail(403, "Owner access required");
  next();
};
