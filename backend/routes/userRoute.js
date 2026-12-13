const router = require("express").Router();
const ctrl = require("../controllers/userController");
const finance = require("../controllers/financeController");
const auth = require("../middleware/auth");
const member = require("../middleware/isMember");
const rate = require("../middleware/rateLimit");

router.post("/signup", rate("signup", 10, 900), ctrl.signup);
router.post("/login", rate("login", 20, 900), ctrl.login);
router.get("/profile", auth, ctrl.getProfile);
router.put("/profile", auth, ctrl.updateProfile);
router.post("/logout", auth, ctrl.logout);
router.get("/dashboard", auth, member, ctrl.dashboard);
router.get("/memberships", auth, member, ctrl.membershipHistory);
router.get("/payments", auth, member, ctrl.paymentHistory);
router.get("/finance/dues", auth, member, finance.memberDues);
router.get("/finance/entries", auth, member, finance.memberEntries);
router.get("/finance/receipts/:reference", auth, finance.receipt);
module.exports = router;
