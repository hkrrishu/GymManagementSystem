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

  await t.test("renewals preserve validity, snapshots and authorization under concurrent and delayed verification", async (sub) => {
    const { dayMs, activeAt } = require("../utils/dates");
    const { renewalEligibility } = require("../services/membershipService");
    const now = new Date();
    const period = (remaining) => ({ startsAt: new Date(+now - dayMs), expiresAt: new Date(+now + remaining) });
    assert.equal(renewalEligibility(period(7 * dayMs + 1), null, now).allowed, false);
    assert.equal(renewalEligibility(period(7 * dayMs), null, now).allowed, true);
    assert.equal(renewalEligibility(period(7 * dayMs - 1), null, now).allowed, true);

    const account = await post("/user/login", { identifier: secondUser.email, password: secondUser.password });
    const cookie = account.cookie;
    const userId = account.data.user._id;
    const fields = { ...planFields, benefits: ["Locker access"], pricePaise: 20000 };
    assert.equal((await post("/admin/plans", { ...fields, benefits: [4] }, owner.cookie)).status, 400);
    const renewedPlan = (await post("/admin/plans", fields, owner.cookie)).data;
    const orders = new Map();
    let status = "SUCCESS";
    let completed = new Date(Date.now() - 1000);
    sub.mock.method(cashfree, "createOrder", async (order) => {
      orders.set(order.order_id, order);
      return { ...order, payment_session_id: "session_" + order.order_id, order_status: "ACTIVE" };
    });
    sub.mock.method(cashfree, "fetchOrder", async (id) => ({ ...orders.get(id), order_status: status === "SUCCESS" ? "PAID" : "ACTIVE" }));
    sub.mock.method(cashfree, "fetchPayments", async (id) => [{
      payment_status: status, payment_amount: orders.get(id).order_amount, payment_currency: "INR",
      cf_payment_id: "transaction_" + id, payment_completion_time: completed.toISOString(),
    }]);

    const checkout = (planId) => post("/payment/create-order", { planId }, cookie);
    const verify = (id) => post("/payment/status/" + id, {}, cookie);
    const initial = await checkout(plan._id);
    assert.equal(initial.status, 201);
    assert.deepEqual((await verify(initial.data.orderId)).data.membership.benefits, []);
    assert.equal((await checkout(renewedPlan._id)).status, 409);
    const expiry = new Date(Date.now() + 2 * dayMs);
    await Membership.updateOne({ userId }, { expiresAt: expiry });
    const concurrent = await Promise.all([checkout(renewedPlan._id), checkout(renewedPlan._id)]);
    assert.deepEqual(concurrent.map((response) => response.status), [201, 201]);
    assert.equal((await checkout(plan._id)).status, 409);
    const order = concurrent[0].data.orderId;
    assert.equal(concurrent[1].data.orderId, order);
    for (const unpaid of ["PENDING", "FAILED", "USER_DROPPED"]) {
      status = unpaid;
      assert.equal((await verify(order)).status, 200);
      assert.equal(await Membership.countDocuments({ userId }), 1);
    }
    await put("/admin/plans/" + renewedPlan._id, { ...fields, benefits: [], durationDays: 14 }, owner.cookie);
    status = "SUCCESS";
    completed = new Date(Date.now() - 250);
    const raw = JSON.stringify({ type: "PAYMENT_SUCCESS_WEBHOOK", data: { order: { order_id: order } } });
    const time = String(Date.now());
    const signature = createHmac("sha256", process.env.CASHFREE_CLIENT_SECRET).update(time + raw).digest("base64");
    const webhook = () => request("/payment/webhook", {
      method: "POST", body: JSON.parse(raw), headers: { "x-webhook-timestamp": time, "x-webhook-signature": signature },
    });
    const confirmations = await Promise.all([verify(order), webhook(), webhook()]);
    assert.ok(confirmations.every((response) => response.status === 200), JSON.stringify(confirmations));
    const renewal = confirmations[0].data.membership;
    assert.equal(renewal.startsAt, expiry.toISOString());
    assert.equal(new Date(renewal.expiresAt).getTime(), +expiry + fields.durationDays * dayMs);
    assert.deepEqual(renewal.benefits, fields.benefits);
    assert.equal(await Membership.countDocuments({ userId }), 2);
    assert.equal((await checkout(renewedPlan._id)).status, 409);
    const overview = (await get("/user/dashboard", cookie)).data;
    assert.equal(overview.membership.planId, plan._id);
    assert.equal(overview.upcoming.planId, renewedPlan._id);
    assert.equal((await get("/attendance/eligibility", cookie)).data.membership.planName, plan.name);
    assert.equal(await Membership.countDocuments({ userId, ...activeAt(expiry) }), 1);
    assert.equal(String((await Membership.findOne({ userId, ...activeAt(expiry) })).planId), renewedPlan._id);
    const history = (await get("/user/memberships?limit=1", cookie)).data;
    assert.equal(history.total, 2);
    assert.equal(history.items[0].purchaseType, "renewal");
    assert.equal(history.items[0].status, "upcoming");
    assert.equal(history.items[0].paymentId.orderId, order);
    assert.equal((await get("/admin/members/" + userId + "/memberships", cookie)).status, 403);
    assert.equal((await get("/admin/members/" + userId + "/memberships", owner.cookie)).data.total, 2);
    assert.equal((await get("/user/memberships")).status, 401);

    // Move the fixture periods into the past and verify purchase after expiry.
    const before = new Date(Date.now() - 5000);
    await Membership.updateOne({ _id: renewal._id }, { startsAt: new Date(+before - dayMs), expiresAt: before });
    await Membership.updateOne({ paymentId: (await Payment.findOne({ orderId: initial.data.orderId }))._id },
      { startsAt: new Date(+before - 2 * dayMs), expiresAt: new Date(+before - dayMs) });
    const expiredCheckout = await checkout(renewedPlan._id);
    assert.equal(expiredCheckout.status, 201);
    completed = new Date();
    assert.equal((await verify(expiredCheckout.data.orderId)).data.membership.startsAt, completed.toISOString());
    const latest = await Membership.findOne({ userId }).sort({ expiresAt: -1 });
    await Membership.updateOne({ _id: latest._id }, { expiresAt: new Date(Date.now() + dayMs) });
    const delayed = await checkout(plan._id);
    assert.equal(delayed.status, 201);
    const endedAt = new Date(Date.now() - 100);
    await Membership.updateOne({ _id: latest._id }, {
      startsAt: new Date(+endedAt - 5000), expiresAt: endedAt,
    });
    assert.equal((await get("/attendance/eligibility", cookie)).data.eligible, false);
    completed = new Date(+endedAt - 1000);
    const delayedResult = await verify(delayed.data.orderId);
    assert.equal(delayedResult.data.membership.startsAt, endedAt.toISOString());
    assert.equal((await get("/attendance/eligibility", cookie)).data.eligible, true);
    assert.equal((await post("/attendance/check-in", {}, cookie)).status, 201);
  });

  await t.test("cash dues, receipts, refund caps and financial reports", async (sub) => {
    const { CashAccount, FinanceEntry } = require("../models");
    const member = await addMember({ ...regularUser, name: "=Finance Fixture", email: "finance@example.test" });
    const memberLogin = await post("/user/login", { identifier: member.email, password: regularUser.password });
    const configured = await post("/admin/plans", { ...planFields, pricePaise: 150000 }, owner.cookie);
    const now = new Date(Date.now() - 1000).toISOString();
    const input = { key: randomUUID(), userId: member.id, planId: configured.data._id, amountPaise: 100000, date: now };
    assert.equal((await post("/admin/finance/cash", input, memberLogin.cookie)).status, 403);
    const [cash, retry] = await Promise.all(Array.from({ length: 2 }, () => post("/admin/finance/cash", input, owner.cookie)));
    assert.equal(cash.status, 201, JSON.stringify(cash.data));
    assert.equal(cash.data._id, retry.data._id);
    const account = cash.data.paymentId;
    assert.equal((await get("/user/finance/dues", memberLogin.cookie)).data.balance, 50000);
    assert.equal((await get("/attendance/eligibility", memberLogin.cookie)).data.eligible, true);
    assert.equal((await post("/admin/finance/cash", { ...input, key: randomUUID() }, owner.cookie)).status, 409);
    const collect = (value, reference = randomUUID()) => post("/admin/finance/accounts/" + account + "/collect",
      { key: reference, amountPaise: value, date: now }, owner.cookie);
    assert.equal((await collect(-1)).status, 400);
    const pair = await Promise.all([collect(50000), collect(50000)]);
    assert.deepEqual(pair.map((row) => row.status).sort(), [201, 409]);
    assert.equal(await Membership.countDocuments({ userId: member._id }), 1);
    assert.equal((await CashAccount.findById(account)).outstandingPaise, 0);
    const issue = (value, options = {}) => post("/admin/finance/accounts/" + account + "/refund", {
      key: randomUUID(), collectionId: cash.data._id, amountPaise: value, date: now,
      note: "Member request", chargeDecision: "due", accessDecision: "keep", ...options,
    }, owner.cookie);
    assert.equal((await issue(20000)).status, 201);
    assert.equal((await issue(80001)).status, 409);
    assert.equal((await get("/attendance/eligibility", memberLogin.cookie)).data.eligible, true);
    assert.equal((await issue(80000, { chargeDecision: "reduce", accessDecision: "revoke" })).status, 201);
    assert.equal((await get("/attendance/eligibility", memberLogin.cookie)).data.eligible, false);
    const recorded = await FinanceEntry.findById(cash.data._id);
    assert.equal(recorded.balanceAfter, 50000);
    assert.equal(recorded.amountPaise, 100000);

    const pdf = (cookie) => fetch(host + "/api/user/finance/receipts/" + cash.data._id, { headers: { Cookie: cookie } });
    const response = await pdf(memberLogin.cookie);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/pdf/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    assert.equal((await pdf(owner.cookie)).status, 200);
    const otherLogin = await post("/user/login", { identifier: secondUser.email, password: secondUser.password });
    assert.equal((await pdf(otherLogin.cookie)).status, 404);

    const other = await addMember({ ...regularUser, email: "unpaid@example.test" });
    assert.equal((await post("/admin/finance/cash", { ...input, userId: other.id, key: randomUUID(), amountPaise: 0 }, owner.cookie)).status, 201);
    const report = await get("/admin/finance/report?method=cash&status=paid", owner.cookie);
    assert.equal(report.status, 200, JSON.stringify(report.data));
    assert.equal(report.data.days.filter((row) => row._id.type === "collection").reduce((n, row) => n + row.amount, 0), 150000);
    assert.equal(report.data.days.filter((row) => row._id.type === "refund").reduce((n, row) => n + row.amount, 0), 100000);
    const csv = await fetch(host + "/api/admin/finance/export?method=cash", { headers: { Cookie: owner.cookie } });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /"'=Finance Fixture"/);

    const payment = await Payment.findOne({ status: "paid" });
    let providerStatus = "PENDING";
    let refundId;
    sub.mock.method(cashfree, "fetchRefund", async (order, refund) => {
      if (!refundId) throw Object.assign(new Error("Not found"), { response: { status: 404 } });
      return { refund_id: refund, order_id: order, refund_status: providerStatus, refund_currency: "INR",
        refund_amount: 100, processed_at: now, cf_refund_id: "provider-ref" };
    });
    sub.mock.method(cashfree, "createRefund", async (order, refund) => {
      refundId = refund.refund_id;
      return { refund_status: "SUCCESS" };
    });
    const online = await post("/admin/finance/accounts/" + payment.id + "/refund", {
      key: randomUUID(), amountPaise: 10000, note: "Refund request", chargeDecision: "reduce", accessDecision: "keep",
    }, owner.cookie);
    assert.equal(online.status, 201, JSON.stringify(online.data));
    assert.equal(online.data.status, "pending");
    providerStatus = "FAILED";
    assert.equal((await post("/admin/finance/refunds/" + online.data._id + "/verify", {}, owner.cookie)).data.status, "failed");
    refundId = undefined;
    providerStatus = "PENDING";
    const done = await post("/admin/finance/accounts/" + payment.id + "/refund", {
      key: randomUUID(), amountPaise: 10000, note: "Refund request", chargeDecision: "due", accessDecision: "keep",
    }, owner.cookie);
    assert.equal(done.data.status, "pending");
    assert.equal((await Payment.findById(payment.id)).outstandingPaise || 0, 0);
    providerStatus = "SUCCESS";
    const verifications = await Promise.all(Array.from({ length: 2 }, () =>
      post("/admin/finance/refunds/" + done.data._id + "/verify", {}, owner.cookie)));
    assert.ok(verifications.every((reply) => reply.data.status === "paid"));
    assert.equal((await Payment.findById(payment.id)).outstandingPaise, 10000);
    const fullMember = await addMember({ ...regularUser, email: "fully-paid@example.test" });
    const full = await post("/admin/finance/cash", { ...input, key: randomUUID(), userId: fullMember.id, amountPaise: 150000 }, owner.cookie);
    assert.equal(full.status, 201);
    assert.equal(full.data.balanceAfter, 0);
    assert.equal(await Membership.countDocuments({ userId: fullMember.id }), 1);
  });
});
