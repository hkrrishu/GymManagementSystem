const router = require("express").Router();
const ctrl = require("../controllers/membershipController");
router.get("/", ctrl.list);
module.exports = router;
