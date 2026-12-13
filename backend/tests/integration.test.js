const assert = require("node:assert/strict");
const { createHmac, randomUUID } = require("node:crypto");
const { once } = require("node:events");
const { test } = require("node:test");
const mongoose = require("mongoose");

const testUri = process.env.GYMPULSE_TEST_MONGODB_URI;
const regularUser = { name: "Asha Test", email: "asha@example.test", phone: "9876543210", password: "test7890" };
const secondUser = { ...regularUser, name: "Ishan Test", email: "ishan@example.test", phone: "9876543211" };
const planFields = { name: "Starter", description: "Gym floor access", durationDays: 30, pricePaise: 129900, active: true };
const trainerFields = { name: "Trainer Test", specialization: "Strength", bio: "Resistance training", pricePaise: 250000, active: true };

test("GymPulse API with a local MongoDB replica set", { skip: !testUri }, async (t) => {
  const isolated = new URL(testUri);
  assert.equal(isolated.protocol, "mongodb:");
  assert.ok(["127.0.0.1", "localhost"].includes(isolated.hostname), "Use an isolated loopback MongoDB replica set");
  isolated.pathname = "/gympulse_test_" + randomUUID().replaceAll("-", "");
  process.env.MONGODB_URI = isolated.href;
  process.env.JWT_SECRET = randomUUID() + randomUUID();
  process.env.APP_URL = "http://localhost:3999";
  process.env.BREVO_API_KEY = "";
  process.env.CASHFREE_CLIENT_ID = "";
  const app = require("../app");
  const connect = require("../utils/dbConnection");
  const { addMember } = require("../controllers/userController");
  const { Attendance, Payment, Membership, PersonalTraining } = require("../models");
  const cashfree = require("../services/cashfreeService");
  const { dayAt } = require("../utils/dates");

  const server = app.listen(0, "127.0.0.1");
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    if (mongoose.connection.readyState === 1) await mongoose.connection.dropDatabase();
    await mongoose.disconnect();
  });
  await once(server, "listening");
  const host = "http://127.0.0.1:" + server.address().port;

  async function request(path, { method = "GET", body, cookie, headers = {} } = {}) {
    const response = await fetch(host + "/api" + path, {
      method, headers: { ...headers, ...(body === undefined ? {} : { "Content-Type": "application/json" }), ...(cookie ? { Cookie: cookie } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: response.status, data: await response.json(), cookie: response.headers.get("set-cookie")?.split(";")[0], headers: response.headers };
  }

  const post = (path, body, cookie) => request(path, { method: "POST", body, cookie });
  const put = (path, body, cookie) => request(path, { method: "PUT", body, cookie });
  const get = (path, cookie) => request(path, { cookie });
  const remove = (path, cookie) => request(path, { method: "DELETE", cookie });

  await connect();
  const credentials = { ...regularUser, name: "Owner Test", email: "owner@example.test", phone: "9876543212" };
  await addMember(credentials, "admin");
  const owner = await post("/user/login", { identifier: credentials.email, password: credentials.password });
  assert.equal(owner.status, 200);
  let ash, ishan, plan, trainer;

  await t.test("Express serves pages and compiled frontend assets", async () => {
    const assets = [
      ["/", /text\/html/], ["/admin.html", /text\/html/], ["/dashboard", /text\/html/],
      ["/css/utilities.css", /text\/css/], ["/js/workspace.js", /javascript/],
      ["/assets/icons.svg", /image\/svg/], ["/assets/vendor/chart.min.js", /javascript/],
    ];
    for (const [path, type] of assets) {
      const response = await fetch(host + path);
      assert.equal(response.status, 200, path);
      assert.match(response.headers.get("Content-Type"), type, path);
      assert.ok((await response.text()).length > 0, path);
    }
    assert.equal((await fetch(host + "/backend/.env")).status, 404);
  });

  await t.test("auth, roles, rate limit, cookies and private routes", async () => {
    assert.equal((await get("/health")).status, 200);
    assert.equal((await get("/admin/dashboard")).status, 401);
    assert.equal((await post("/user/login", { identifier: credentials.email, password: "wrong password" })).status, 401);
    ash = await post("/user/signup", { ...regularUser, role: "admin" });
    assert.equal(ash.status, 201);
    assert.equal(ash.data.user.role, "user");
    assert.match(ash.headers.get("set-cookie"), /HttpOnly.*SameSite=Lax/);
    assert.equal(ash.data.token, undefined);
    assert.equal((await post("/user/signup", regularUser)).status, 409);
    ishan = await post("/user/signup", secondUser);
    assert.equal(ishan.status, 201);
    assert.equal((await get("/admin/members/" + ishan.data.user._id, ash.cookie)).status, 403);
    assert.equal((await get("/user/dashboard?userId=" + ishan.data.user._id, ash.cookie)).data.user._id, ash.data.user._id);
    assert.equal((await request("/user/profile", { method: "PUT", cookie: ash.cookie, body: regularUser, headers: { Origin: "https://other.example.test" } })).status, 403);
    assert.equal((await post("/user/login", { identifier: secondUser.phone, password: secondUser.password })).status, 200);
    const invalid = { ...secondUser, email: "not-an-email" };
    const trials = await Promise.all(Array.from({ length: 8 }, () => post("/user/signup", invalid)));
    assert.ok(trials.some((result) => result.status === 429));
  });

  await t.test("owner member, plan and trainer management", async () => {
    const created = await post("/admin/members", { ...regularUser, email: "owner-created@example.test", name: "Owner Created" }, owner.cookie);
    assert.equal(created.status, 201);
    assert.equal((await get("/admin/members?q=Owner%20Created", owner.cookie)).data.total, 1);
    assert.equal((await put("/admin/members/" + created.data._id, { ...created.data, name: "Edited Name" }, owner.cookie)).data.name, "Edited Name");
    assert.equal((await remove("/admin/members/" + created.data._id, owner.cookie)).status, 200);
    assert.equal((await get("/admin/members/" + created.data._id, owner.cookie)).data.user.active, false);
    plan = (await post("/admin/plans", planFields, owner.cookie)).data;
    assert.ok(plan._id);
    assert.equal((await get("/membership")).data.total, 1);
    assert.equal((await put("/admin/plans/" + plan._id, { ...planFields, active: false }, owner.cookie)).status, 200);
    assert.equal((await get("/membership")).data.total, 0);
    assert.equal((await put("/admin/plans/" + plan._id, planFields, owner.cookie)).status, 200);
    trainer = (await post("/admin/trainers", trainerFields, owner.cookie)).data;
    assert.ok(trainer._id);
    assert.equal((await put("/admin/trainers/" + trainer._id, { ...trainerFields, bio: "New profile" }, owner.cookie)).data.bio, "New profile");
    assert.equal((await get("/trainers")).data.total, 1);
    assert.equal((await post("/trainers/" + trainer._id + "/request", {}, ash.cookie)).data.request.status, "requested");
    assert.equal((await post("/trainers/" + trainer._id + "/request", {}, ash.cookie)).status, 200);
    assert.equal(await PersonalTraining.countDocuments(), 1);
    assert.equal((await get("/admin/trainers/" + trainer._id + "/members", owner.cookie)).data.total, 1);
    assert.equal((await put("/admin/trainers/" + trainer._id, { ...trainerFields, active: false }, owner.cookie)).status, 200);
    assert.equal((await get("/trainers")).data.total, 0);
  });

  let orderId;
  await t.test("payments use server snapshots and activate exactly once after verification", async (sub) => {
    const now = new Date();
    let gatewayStatus = "ACTIVE";
    let attemptStatus = "PENDING";
    let wrongAmount = false;
    const create = sub.mock.method(cashfree, "createOrder", async (order) => ({
      ...order, payment_session_id: "fixture-session", order_status: "ACTIVE",
    }));
    sub.mock.method(cashfree, "fetchOrder", async (id) => ({
      order_id: id, order_amount: wrongAmount ? 1 : 1299, order_currency: "INR", order_status: gatewayStatus,
    }));
    sub.mock.method(cashfree, "fetchPayments", async () => [{
      payment_status: attemptStatus, payment_amount: 1299, payment_currency: "INR", cf_payment_id: "fixture-id",
      payment_completion_time: now.toISOString(),
    }]);
    assert.equal((await post("/attendance/check-in", {}, ash.cookie)).status, 403);
    assert.equal((await post("/payment/create-order", { planId: plan._id }, ash.cookie)).status, 503);
    assert.equal(await Payment.countDocuments(), 0);
    process.env.CASHFREE_CLIENT_ID = "local_checkout_fixture";
    process.env.CASHFREE_CLIENT_SECRET = randomUUID();
    const checkout = await post("/payment/create-order", { planId: plan._id, pricePaise: 1 }, ash.cookie);
    assert.equal(checkout.status, 201, JSON.stringify(checkout.data));
    assert.equal(checkout.data.amountPaise, 129900);
    orderId = checkout.data.orderId;
    assert.equal(create.mock.calls[0].arguments[0].order_amount, 1299);
    assert.equal((await post("/payment/create-order", { planId: plan._id }, ash.cookie)).data.orderId, orderId);
    assert.equal(create.mock.callCount(), 1);
    assert.equal((await post("/payment/status/" + orderId, {}, ishan.cookie)).status, 404);
    assert.equal((await post("/payment/status/" + orderId, {}, ash.cookie)).data.status, "pending");
    assert.equal(await Membership.countDocuments(), 0);
    attemptStatus = "FAILED";
    assert.equal((await post("/payment/status/" + orderId, {}, ash.cookie)).data.status, "failed");
    attemptStatus = "USER_DROPPED";
    assert.equal((await post("/payment/status/" + orderId, {}, ash.cookie)).data.status, "cancelled");
    wrongAmount = true;
    assert.equal((await post("/payment/status/" + orderId, {}, ash.cookie)).status, 409);
    wrongAmount = false;
    gatewayStatus = "PAID";
    attemptStatus = "SUCCESS";
    assert.equal((await put("/admin/plans/" + plan._id, { ...planFields, pricePaise: 5000, durationDays: 10 }, owner.cookie)).status, 200);
    const result = await Promise.all(Array.from({ length: 4 }, () => post("/payment/status/" + orderId, {}, ash.cookie)));
    for (const reply of result) {
      assert.equal(reply.status, 200, JSON.stringify(reply.data));
      assert.equal(reply.data.membership.durationDays, 30);
      assert.equal(reply.data.membership.pricePaise, 129900);
      assert.equal(reply.data.transactionId, "fixture-id");
    }
    assert.equal(await Payment.countDocuments({ status: "paid" }), 1);
    assert.equal(await Membership.countDocuments(), 1);
    assert.equal((await post("/payment/create-order", { planId: plan._id }, ash.cookie)).status, 409);
    assert.equal((await get("/admin/plans/" + plan._id + "/members", owner.cookie)).data.total, 1);
    assert.equal((await post("/payment/webhook", { type: "PAYMENT_SUCCESS_WEBHOOK" })).status, 400);
    process.env.CASHFREE_CLIENT_ID = "local_webhook_fixture";
    process.env.CASHFREE_CLIENT_SECRET = randomUUID();
    process.env.CASHFREE_ENV = "SANDBOX";
    const raw = '{"type":"PAYMENT_SUCCESS_WEBHOOK", "data":{"order":{"order_id":"' + orderId + '","order_amount":1299.00}}}';
    const timestamp = String(Date.now());
    const signature = createHmac("sha256", process.env.CASHFREE_CLIENT_SECRET).update(timestamp + raw).digest("base64");
    const hook = (body) => fetch(host + "/api/payment/webhook", {
      method: "POST", body, headers: {
        "Content-Type": "application/json", "x-webhook-timestamp": timestamp, "x-webhook-signature": signature,
      },
    });
    assert.equal((await hook(raw)).status, 200);
    assert.equal((await hook(raw.replace("1299.00", "1299"))).status, 401);
    assert.equal(await Membership.countDocuments(), 1);
  });

  await t.test("QR attendance, calendar, authorization, corrections and dashboard totals", async () => {
    const qr = await get("/admin/attendance/qr", owner.cookie);
    assert.equal(qr.data.url, "http://localhost:3999/attendance.html");
    assert.match(qr.data.qr, /^data:image\/png;base64,/);
    assert.equal((await get("/admin/attendance/qr", ash.cookie)).status, 403);
    const userId = ash.data.user._id;
    const today = dayAt();
    const checks = await Promise.all(Array.from({ length: 4 }, () => post("/attendance/check-in", { userId: ishan.data.user._id, checkedInAt: "2020-01-01T00:00:00Z" }, ash.cookie)));
    assert.deepEqual(checks.map((check) => check.status).sort(), [200, 200, 200, 201]);
    assert.ok(checks.every((check) => check.data.record.userId === userId && check.data.record.attendanceDate === today));
    assert.equal(await Attendance.countDocuments(), 1);
    assert.equal((await get("/attendance/month", ash.cookie)).data.total, 1);
    assert.equal((await get("/attendance/month?month=2026-13", ash.cookie)).status, 400);
    assert.equal((await get("/attendance/history?userId=" + userId, ishan.cookie)).data.total, 0);
    const previous = new Date(Date.now() - 86400000).toISOString();
    assert.equal((await post("/admin/attendance", { userId, checkedInAt: previous }, owner.cookie)).status, 403);
    await Membership.updateOne({ userId }, { startsAt: new Date(previous) });
    const manual = await post("/admin/attendance", { userId, checkedInAt: previous }, owner.cookie);
    assert.equal(manual.status, 201);
    assert.equal((await post("/admin/attendance", { userId, checkedInAt: previous }, owner.cookie)).status, 409);
    assert.equal((await put("/admin/attendance/" + manual.data._id, { userId, checkedInAt: previous }, owner.cookie)).status, 200);
    assert.equal((await remove("/admin/attendance/" + manual.data._id, ash.cookie)).status, 403);
    assert.equal((await remove("/admin/attendance/" + manual.data._id, owner.cookie)).status, 200);
    const dashboard = await get("/admin/dashboard", owner.cookie);
    assert.equal(dashboard.status, 200, JSON.stringify(dashboard.data));
    assert.equal(dashboard.data.totalMembers, 3);
    assert.equal(dashboard.data.activeMembers, 1);
    assert.equal(dashboard.data.expiredMembers, 0);
    assert.equal(dashboard.data.attendanceToday, 1);
    assert.equal(dashboard.data.revenuePaise, 129900);
    assert.equal(dashboard.data.distribution[0].count, 1);
    assert.equal((await get("/admin/payments?q=Asha", owner.cookie)).data.total, 1);
    const paid = await Payment.findOne({ orderId });
    await Membership.updateOne({ paymentId: paid._id }, { expiresAt: new Date(Date.now() - 1000) });
    assert.equal((await post("/attendance/check-in", {}, ash.cookie)).status, 403);
    assert.equal((await get("/admin/dashboard", owner.cookie)).data.expiredMembers, 1);
    assert.equal((await remove("/admin/members/" + userId, owner.cookie)).status, 200);
    assert.equal((await post("/attendance/check-in", {}, ash.cookie)).status, 401);
    assert.equal((await post("/user/logout", {}, ishan.cookie)).status, 200);
    assert.equal((await get("/user/profile", ishan.cookie)).status, 401);
  });
});
