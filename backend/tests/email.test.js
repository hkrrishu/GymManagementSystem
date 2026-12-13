const assert = require("node:assert/strict");
const { test } = require("node:test");
const { emailTemplate } = require("../services/emailService");
const { dateKey, dayAt, membershipStatus } = require("../utils/dates");
const { search, imageUrl, password } = require("../utils/validation");
const cashfree = require("../services/cashfreeService");
const { createHmac } = require("node:crypto");

const member = { name: "<img src=x onerror=alert(1)>" };
const membership = { planName: "Strength & Mobility", startsAt: new Date("2026-07-01T00:00:00Z"), expiresAt: new Date("2026-07-31T00:00:00Z") };
const payment = { amountPaise: 129900, transactionId: "test_1234" };

test("email templates include the correct details and escape member input", () => {
  for (const type of ["welcome", "activation", "payment", "reminder", "renewal"]) {
    const html = emailTemplate(type, member, type === "welcome" ? undefined : membership, type === "payment" ? payment : undefined);
    assert.match(html, /GymPulse/);
    assert.match(html, /&lt;img/);
    assert.doesNotMatch(html, /<img src=x/);
    if (type !== "welcome") assert.match(html, /Strength &amp; Mobility/);
    if (type === "payment") assert.match(html, /test_1234/);
  }
});

test("gym dates and expiry boundaries use server time", () => {
  if (!process.env.GYM_TIMEZONE || process.env.GYM_TIMEZONE === "Asia/Kolkata") {
    assert.equal(dayAt(new Date("2026-07-01T18:29:59Z")), "2026-07-01");
    assert.equal(dayAt(new Date("2026-07-01T18:30:00Z")), "2026-07-02");
  }
  assert.equal(membershipStatus(membership, membership.expiresAt), "expired");
  assert.throws(() => dateKey("2026-02-30"), { status: 400 });
});

test("catalogue image URLs and name searches use validated input", () => {
  assert.equal(search(" A.* ").test("A.*"), true);
  assert.equal(search(" A.* ").test("Anything"), false);
  assert.throws(() => search({ $ne: "" }), { status: 400 });
  assert.throws(() => imageUrl("http://example.com/image.png"), { status: 400 });
  assert.throws(() => imageUrl("https://127.0.0.1/image.png"), { status: 400 });
  assert.equal(imageUrl("https://example.com/image.png"), "https://example.com/image.png");
});

test("Cashfree SDK validates the signature against the unmodified webhook body", () => {
  process.env.CASHFREE_CLIENT_ID = "local_only_provider_fixture";
  process.env.CASHFREE_CLIENT_SECRET = "local_only_signature_test";
  process.env.CASHFREE_ENV = "SANDBOX";
  const timestamp = "1784550000000";
  const raw = '{"type":"PAYMENT_SUCCESS_WEBHOOK", "data":{"order":{"order_id":"fixture","order_amount":123.00}}}';
  const signature = createHmac("sha256", process.env.CASHFREE_CLIENT_SECRET).update(timestamp + raw).digest("base64");
  assert.equal(cashfree.verifyWebhook(signature, raw, timestamp).data.order.order_id, "fixture");
  assert.throws(() => cashfree.verifyWebhook(signature, raw.replace("123.00", "123"), timestamp), { status: 401 });
});

test("passwords accept eight characters and retain the bcrypt byte limit", () => {
  assert.equal(password("test7890"), "test7890");
  assert.equal(password("é".repeat(36)), "é".repeat(36));
  assert.throws(() => password("test789"), { status: 400, message: /at least 8 characters/ });
  assert.throws(() => password(" test789 "), { status: 400 });
  assert.throws(() => password("é".repeat(37)), { status: 400 });
});
