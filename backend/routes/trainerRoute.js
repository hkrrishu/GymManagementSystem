const router = require("express").Router();
const ctrl = require("../controllers/trainerController");
const auth = require("../middleware/auth");
const member = require("../middleware/isMember");
const rate = require("../middleware/rateLimit");
router.get("/", ctrl.list);
router.post("/:id/request", auth, member, rate("training", 20, 900), ctrl.requestTraining);
module.exports = router;
