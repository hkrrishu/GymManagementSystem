const router = require("express").Router();
const ctrl = require("../controllers/paymentController");
const auth = require("../middleware/auth");
const member = require("../middleware/isMember");
const rate = require("../middleware/rateLimit");
router.post("/webhook", ctrl.webhook);
router.post("/create-order", auth, member, rate("checkout", 15, 900), ctrl.createOrder);
router.post("/status/:orderId", auth, member, rate("payment-status", 40, 900), ctrl.status);
module.exports = router;
