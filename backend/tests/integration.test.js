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
  const { Attendance, Payment, Membership, PersonalTraining, GymOperation } = require("../models");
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

  async function seedTrainerHours(sub) {
    const schedule = await GymOperation.create({ kind: "schedule", ownerId: owner.data.user._id, starts: dayAt(),
      hours: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, opens: weekday === 2 ? "07:00" : "06:00", closes: "20:00" })),
    });
    sub.after(() => GymOperation.deleteOne({ _id: schedule._id }));
  }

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

  await t.test("owner member, plan and trainer management", async (sub) => {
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
    await seedTrainerHours(sub);
    const endpoint = "/admin/trainers/" + trainer._id + "/schedule";
    const options = await get(endpoint, owner.cookie);
    assert.equal(options.status, 200);
    assert.deepEqual(options.data.slots.find((slot) => slot.start === "06:00").days, [1, 3, 4, 5, 6]);
    assert.equal((await put(endpoint, { workingDays: [1, 2], slots: [{ start: "06:00", active: true }] }, owner.cookie)).status, 400);
    const schedule = await put(endpoint,
      { workingDays: [1, 2, 3, 4, 5, 6], slots: [{ start: "07:00", active: true }] }, owner.cookie);
    assert.equal(schedule.status, 200);
    assert.equal((await post("/trainers/" + trainer._id + "/request", { slotId: schedule.data.slots[0]._id }, ash.cookie)).status, 409);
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
    assert.equal((await post("/payment/create-order", { planId: plan._id, acceptTerms: true }, ash.cookie)).status, 503);
    assert.equal(await Payment.countDocuments(), 0);
    process.env.CASHFREE_CLIENT_ID = "local_checkout_fixture";
    process.env.CASHFREE_CLIENT_SECRET = randomUUID();
    const checkout = await post("/payment/create-order", { planId: plan._id, pricePaise: 1, acceptTerms: true }, ash.cookie);
    assert.equal(checkout.status, 201, JSON.stringify(checkout.data));
    assert.equal(checkout.data.amountPaise, 129900);
    orderId = checkout.data.orderId;
    assert.equal(create.mock.calls[0].arguments[0].order_amount, 1299);
    assert.equal((await post("/payment/create-order", { planId: plan._id, acceptTerms: true }, ash.cookie)).data.orderId, orderId);
    assert.equal(create.mock.callCount(), 1);
    assert.ok((await Payment.findOne({ orderId })).termsAcceptedAt);
    assert.equal((await post("/payment/cash", { planId: plan._id, acceptTerms: true }, ash.cookie)).status, 409);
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
    assert.equal((await post("/payment/create-order", { planId: plan._id, acceptTerms: true }, ash.cookie)).status, 409);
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

    const checkout = (planId) => post("/payment/create-order", { planId, acceptTerms: true }, cookie);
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

  await t.test("cash requests, atomic approval and invoices", async () => {
    const { FinanceEntry } = require("../models");
    const member = await addMember({ ...regularUser, name: "=Finance Fixture", email: "finance@example.test" });
    const { cookie } = await post("/user/login", { identifier: member.email, password: regularUser.password });
    const configured = await post("/admin/plans", { ...planFields, pricePaise: 150000 }, owner.cookie);
    const input = { planId: configured.data._id, amountPaise: 1, acceptTerms: true };
    const queue = "/admin/members/cash-requests";
    const dashboardRevenue = async () => (await get("/admin/dashboard", owner.cookie)).data.revenuePaise;
    const baseline = await dashboardRevenue();
    const requestCash = () => post("/payment/cash", input, cookie);

    assert.equal((await post("/payment/cash", { ...input, acceptTerms: false }, cookie)).status, 400);
    assert.equal((await post("/payment/create-order", { planId: input.planId }, cookie)).status, 400);
    assert.equal((await get(queue, cookie)).status, 403);
    const requests = await Promise.all([requestCash(), requestCash()]);
    assert.deepEqual(requests.map((row) => row.status).sort(), [201, 409]);
    const { _id } = requests.find((row) => row.status === 201).data;
    assert.equal((await get(queue, owner.cookie)).data.total, 1);
    assert.equal((await get("/user/dashboard", cookie)).data.pendingCash.amountPaise, 150000);
    assert.equal((await post("/payment/create-order", input, cookie)).status, 409);
    assert.equal(await Membership.countDocuments({ userId: member._id }), 0);
    const pdf = (session, reference = _id) =>
      fetch(host + "/api/user/finance/receipts/" + reference, { headers: { Cookie: session } });
    assert.equal((await pdf(cookie)).status, 404);
    assert.equal((await remove("/payment/cash/" + _id, cookie)).status, 200);
    assert.equal((await post(queue + "/" + _id + "/approve", { receivedInFull: true }, owner.cookie)).status, 409);

    const rejected = await requestCash();
    assert.equal((await post(queue + "/" + rejected.data._id + "/reject", {}, owner.cookie)).data.status, "rejected");
    assert.equal(await dashboardRevenue(), baseline);

    const purchase = await requestCash();
    const approve = (receivedInFull) => post(queue + "/" + purchase.data._id + "/approve", { receivedInFull }, owner.cookie);
    assert.equal((await approve(false)).status, 400);
    const approvals = await Promise.all([approve(true), approve(true)]);
    assert.deepEqual(approvals.map((row) => row.status).sort(), [200, 409]);
    const membership = await Membership.findOne({ userId: member._id });
    assert.equal(membership.pricePaise, 150000);
    assert.equal(await Membership.countDocuments({ userId: member._id }), 1);
    assert.ok((await Payment.findById(purchase.data._id)).termsAcceptedAt);
    assert.equal((await get("/attendance/eligibility", cookie)).data.eligible, true);
    assert.equal(await dashboardRevenue(), baseline + 150000);
    const response = await pdf(cookie, purchase.data._id);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /application\/pdf/);
    assert.equal(Buffer.from(await response.arrayBuffer()).subarray(0, 4).toString(), "%PDF");
    assert.equal((await pdf(owner.cookie, purchase.data._id)).status, 200);
    const other = await post("/user/login", { identifier: secondUser.email, password: secondUser.password });
    assert.equal((await pdf(other.cookie, purchase.data._id)).status, 404);

    const expiry = new Date(Date.now() + 2 * 86400000);
    await Membership.updateOne({ _id: membership._id }, { expiresAt: expiry });
    const renewal = await requestCash();
    const pending = (await get("/user/dashboard", cookie)).data;
    assert.equal(pending.membership.expiresAt, expiry.toISOString());
    assert.equal(pending.upcoming, null);
    const renewed = await post(queue + "/" + renewal.data._id + "/approve", { receivedInFull: true }, owner.cookie);
    assert.equal(renewed.data.membership.startsAt, expiry.toISOString());

    const legacy = await FinanceEntry.create({
      _id: randomUUID(), paymentId: membership.paymentId, membershipId: membership._id, userId: member._id,
      ownerId: owner.data.user._id, method: "cash", status: "paid", type: "refund", amountPaise: 10000,
      date: new Date(), fingerprint: "historical-fixture",
    });
    assert.equal(await dashboardRevenue(), baseline + 290000);
    assert.ok(await FinanceEntry.exists({ _id: legacy._id }));
    const csv = await fetch(host + "/api/admin/finance/export?status=paid", { headers: { Cookie: owner.cookie } });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /"'=Finance Fixture"/);
  });

  await t.test("training reservations prevent double booking and cash activates training only", async (sub) => {
    await seedTrainerHours(sub);
    await put("/admin/trainers/" + trainer._id, trainerFields, owner.cookie);
    const { data: listing } = await get("/trainers");
    const slotId = listing.items.find((row) => row._id === trainer._id).slots[0]._id;
    const members = await Promise.all(["finance@example.test", secondUser.email].map((identifier) =>
      post("/user/login", { identifier, password: regularUser.password })));
    const requests = await Promise.all(members.map(({ cookie }) => post("/trainers/" + trainer._id + "/request", { slotId }, cookie)));
    assert.deepEqual(requests.map((row) => row.status), [201, 201]);
    const decisions = await Promise.all(requests.map(({ data }) =>
      post("/admin/trainers/requests/" + data.request._id + "/approve", {}, owner.cookie)));
    assert.deepEqual(decisions.map((row) => row.status).sort(), [200, 409]);
    const winner = decisions.findIndex((row) => row.status === 200);
    const { cookie, data: { user } } = members[winner];
    const gymPeriods = await Membership.countDocuments({ userId: user._id });
    const booking = decisions[winner].data;
    assert.equal((await put("/admin/trainers/" + trainer._id + "/schedule", {
      workingDays: [1, 2, 3, 4, 5, 6], slots: [{ _id: slotId, start: "07:00", active: false }],
    }, owner.cookie)).status, 409);
    const cash = await post("/payment/cash", { trainingId: booking._id, amountPaise: 1, acceptTerms: true }, cookie);
    assert.equal(cash.status, 201);
    assert.equal(cash.data.amountPaise, trainerFields.pricePaise);
    const paid = await post("/admin/trainers/payments/" + cash.data._id + "/approve", { receivedInFull: true }, owner.cookie);
    assert.equal(paid.status, 200);
    assert.equal(new Date(paid.data.training.expiresAt) - new Date(paid.data.training.startsAt), 30 * 86400000);
    assert.equal(await Membership.countDocuments({ userId: user._id }), gymPeriods);
    assert.equal(await PersonalTraining.countDocuments({ trainerId: trainer._id, status: "purchased" }), 1);
    const invoice = await fetch(host + "/api/user/finance/receipts/" + cash.data._id, { headers: { Cookie: cookie } });
    assert.equal(invoice.headers.get("content-type"), "application/pdf");
  });

  await t.test("password reset, private profile and photo validation", async (sub) => {
    const { createHash } = require("node:crypto");
    const { User } = require("../models");
    const photos = require("../services/profilePhotos");
    const member = await addMember({ ...regularUser, email: "profile@example.test" });
    const signin = (password) => post("/user/login", { identifier: member.email, password });
    const login = await signin(regularUser.password);
    const token = "a".repeat(64);
    const resetDigest = createHash("sha256").update(token).digest("hex");
    const message = await post("/user/forgot-password", { email: "missing@example.test" });
    assert.deepEqual((await post("/user/forgot-password", { email: member.email })).data, message.data);
    await User.updateOne({ _id: member._id }, { resetDigest, resetExpiresAt: new Date(Date.now() - 1000) });
    const reset = () => post("/user/reset-password", { token, password: "replacement-pass", confirmPassword: "replacement-pass" });
    assert.equal((await reset()).status, 400);
    await User.updateOne({ _id: member._id }, { resetExpiresAt: new Date(Date.now() + 60_000) });
    assert.equal((await reset()).status, 200);
    assert.equal((await reset()).status, 400);
    assert.equal((await get("/user/profile", login.cookie)).status, 401);
    const { cookie } = await signin("replacement-pass");
    const changed = await put("/user/profile", { ...regularUser, email: member.email, emergencyName: "Asha",
      emergencyPhone: "9876543211", emergencyRelationship: "Sibling", birthDate: "1995-07-01" }, cookie);
    assert.equal(changed.data.user.emergencyRelationship, "Sibling");
    const fixture = await require("sharp")({ create: { width: 16, height: 16, channels: 3, background: "green" } }).webp().toBuffer();
    const objects = new Map();
    sub.mock.method(photos, "upload", async (_, bytes) => {
      const key = randomUUID(); objects.set(key, bytes); return key;
    });
    sub.mock.method(photos, "read", async (key) => objects.get(key));
    sub.mock.method(photos, "remove", async (key) => objects.delete(key));
    const upload = (bytes) => fetch(host + "/api/user/photo", { method: "PUT", body: bytes,
      headers: { Cookie: cookie, "Content-Type": "image/jpeg" } });
    assert.equal((await upload(Buffer.from("fake image"))).status, 400);
    assert.equal((await upload(fixture)).status, 200);
    assert.equal((await upload(fixture)).status, 200);
    assert.equal(objects.size, 1);
    const protectedGet = (path, authorization) => fetch(host + "/api/user/" + path + "/" + member.id, { headers: { Cookie: authorization } });
    const other = await post("/user/login", { identifier: secondUser.email, password: secondUser.password });
    assert.equal((await protectedGet("photo", other.cookie)).status, 404);
    assert.equal((await protectedGet("photo", owner.cookie)).headers.get("content-type"), "image/jpeg");
    assert.equal((await remove("/user/photo", cookie)).status, 200);
    assert.equal(objects.size, 0);
  });

  await t.test("gym publication, timezone dates and notification read state", async () => {
    const { shiftDay } = require("../utils/dates");
    const { GymOperation } = require("../models");
    const { record } = require("../services/notifications");
    const member = await addMember({ ...regularUser, email: "updates@example.test" });
    const { cookie } = await post("/user/login", { identifier: member.email, password: regularUser.password });
    const today = dayAt();
    const tomorrow = shiftDay(today, 1);
    assert.equal((await post("/admin/gym/rule", { title: "Rule", message: "Bring a towel" }, cookie)).status, 403);
    const draft = await post("/admin/gym/announcement", { title: "New classes", message: "<b>Literal content</b>", starts: today, ends: today }, owner.cookie);
    assert.equal(draft.status, 201);
    assert.equal((await get("/user/gym", cookie)).data.announcements.length, 0);
    const publish = (document) => post("/admin/gym/announcement/" + document.data._id + "/visibility", { action: "publish" }, owner.cookie);
    assert.equal((await publish(draft)).status, 200);
    assert.equal((await publish(draft)).status, 200);
    const expired = await post("/admin/gym/announcement", { title: "Old classes", message: "Previously published",
      starts: shiftDay(today, -2), ends: shiftDay(today, -1) }, owner.cookie);
    await publish(expired);
    const closure = await post("/admin/gym/closure", { title: "Holiday", starts: tomorrow, ends: tomorrow }, owner.cookie);
    assert.equal(closure.status, 201);
    const upcoming = await get("/user/gym", cookie);
    assert.equal(upcoming.data.announcements.length, 1);
    assert.equal(upcoming.data.announcements[0].message, "<b>Literal content</b>");
    assert.equal(upcoming.data.closures[0].starts, tomorrow);
    assert.equal((await post("/admin/gym/schedule", { starts: today, hours: [] }, owner.cookie)).status, 400);
    const schedule = await post("/admin/gym/schedule", { starts: tomorrow, hours: [{ weekday: 1, opens: "06:00", closes: "20:00" }] }, owner.cookie);
    assert.equal(schedule.status, 201);
    assert.equal(await GymOperation.countDocuments({ kind: "schedule" }), 1);
    const observations = await Promise.all(Array.from({ length: 3 }, () => record(member._id, "test:payment", "payment", "Payment fixture")));
    assert.equal(observations.length, 3);
    assert.equal((await get("/user/notifications?limit=2", cookie)).data.total, 3);
    assert.equal((await get("/user/notifications", cookie)).data.unread, 3);
    assert.equal((await post("/user/notifications/read", {}, cookie)).status, 200);
    assert.equal((await get("/user/notifications", cookie)).data.unread, 0);
  });

  await t.test("monthly goals and badges reflect actual owner attendance corrections", async () => {
    const member = await addMember({ ...regularUser, email: "goals@example.test" });
    const { cookie } = await post("/user/login", { identifier: member.email, password: regularUser.password });
    const today = dayAt();
    const month = today.slice(0, 7);
    const goal = (target) => put("/attendance/goal", { month, target, userId: ash.data.user._id }, cookie);
    assert.equal((await goal(100)).status, 400);
    assert.equal((await goal(1)).data.monthly.target, 1);
    const timestamp = new Date(Date.now() - 1000);
    const row = await Attendance.create({ userId: member._id, attendanceDate: today, checkedInAt: timestamp,
      source: "admin", recordedBy: member._id });
    const progress = async () => (await get("/attendance/progress?month=" + month, cookie)).data;
    const achieved = await progress();
    assert.equal(achieved.monthly.completed, 1);
    assert.equal(achieved.monthly.percentage, 100);
    assert.ok(achieved.badges.find((badge) => badge.key === "first").earnedOn);
    assert.ok(achieved.badges.find((badge) => badge.key === "month").earnedOn);
    assert.equal((await remove("/admin/attendance/" + row.id, owner.cookie)).status, 200);
    const corrected = await progress();
    assert.equal(corrected.monthly.completed, 0);
    assert.equal(corrected.monthly.target, 1);
    assert.equal(corrected.badges.find((badge) => badge.key === "month").earnedOn, null);
    assert.equal((await get("/attendance/progress")).status, 401);
  });
  await t.test("owner analytics and safe report exports", async () => {
    assert.equal((await get("/admin/analytics")).status, 401);
    assert.equal((await get("/admin/analytics?from=invalid", owner.cookie)).status, 400);
    const result = await get("/admin/analytics", owner.cookie);
    assert.equal(result.status, 200, JSON.stringify(result.data));
    assert.equal(result.data.totalRevenuePaise, result.data.revenueTrend.reduce((sum, row) => sum + row.amountPaise, 0));
    const { memberships, training, total } = result.data.breakdown;
    assert.equal(total.total, memberships.total + training.total);
    assert.equal(total.total, total.cash + total.online);
    assert.equal(total.total, result.data.totalRevenuePaise);
    assert.equal(total.total, result.data.monthlyRevenue.reduce((sum, row) => sum + row.memberships + row.training, 0));
    assert.ok(training.total > 0);
    assert.equal(result.data.historicalRefundsPaise, 10000);
    assert.equal(result.data.netRevenuePaise, total.total - result.data.historicalRefundsPaise);
    assert.ok(result.data.activeMemberships > 0);
    const headers = { Cookie: owner.cookie };
    const csv = await fetch(host + "/api/admin/reports/members?format=csv", { headers });
    assert.equal(csv.status, 200);
    assert.match(await csv.text(), /"'=Finance Fixture/);
    const file = await fetch(host + "/api/admin/reports/analytics?format=xlsx", { headers });
    assert.equal(file.status, 200);
    assert.match(file.headers.get("content-disposition"), /GymPulse_analytics_.*xlsx/);
    assert.equal(Buffer.from(await file.arrayBuffer()).subarray(0, 2).toString(), "PK");
    const finance = await get("/admin/analytics?grouping=weekly", owner.cookie);
    assert.equal(finance.status, 200);
    assert.equal(finance.data.totalRevenuePaise, result.data.totalRevenuePaise);
    for (const kind of ["members", "memberships", "attendance", "payments", "analytics"]) {
      assert.equal((await get("/admin/reports/" + kind + "?format=preview", owner.cookie)).status, 200, kind);
    }
  });
  await t.test("independent feedback and ticket replies are scoped to their member", async () => {
    const member = await post("/user/login", { identifier: secondUser.email, password: secondUser.password });
    assert.equal(member.status, 200);
    const another = await post("/user/login", { identifier: "goals@example.test", password: regularUser.password });
    const feedback = await post("/user/feedback", { category: "complaint", subject: "Feedback fixture", message: "Original", rating: 4 }, member.cookie);
    assert.equal(feedback.status, 201);
    assert.equal((await get("/user/feedback", another.cookie)).data.total, 0);
    assert.equal((await put("/admin/feedback/" + feedback.data._id, { status: "resolved", response: "Reviewed" }, member.cookie)).status, 403);
    assert.equal((await put("/admin/feedback/" + feedback.data._id, { status: "resolved", response: "Reviewed" }, owner.cookie)).status, 200);
    assert.equal((await get("/user/feedback", member.cookie)).data.items[0].response, "Reviewed");
    const ticket = await post("/user/tickets", { category: "account", subject: "Access question", description: "Original" }, member.cookie);
    assert.equal(ticket.status, 201);
    const path = "/tickets/" + ticket.data._id;
    assert.equal((await get("/user" + path, another.cookie)).status, 404);
    assert.equal((await put("/admin" + path, { status: "in-progress", message: "From owner" }, owner.cookie)).status, 200);
    const reply = await put("/user" + path, { message: "From member" }, member.cookie);
    assert.deepEqual(reply.data.replies.map((entry) => entry.author), ["owner", "member"]);
    assert.equal((await get("/user/notifications", member.cookie)).data.items.some((item) => item.category === "support"), true);
  });

  await t.test("tour schedule, duplicates, private contacts and concurrent approval", async () => {
    const { dayAt, shiftDay } = require("../utils/dates");
    const start = shiftDay(dayAt(), 2);
    const date = shiftDay(start, 1);
    assert.equal((await post("/admin/gym/schedule", { starts: start, hours: Array.from({ length: 7 }, (_, weekday) => ({
      weekday, opens: "07:00", closes: "20:00",
    })) }, owner.cookie)).status, 201);
    const form = { name: "Tour visitor", email: "tour@example.test", phone: "9876543219", date, time: "12:00" };
    assert.equal((await post("/tours", { ...form, date: shiftDay(dayAt(), -1) })).status, 400);
    assert.equal((await post("/tours", { ...form, time: "20:00" })).status, 409);
    const first = await post("/tours", form);
    assert.equal(first.status, 201);
    assert.equal(first.data.email, undefined);
    assert.equal((await post("/tours", form)).status, 409);
    assert.equal((await post("/tours", { ...form, email: "tour2@example.test" })).status, 201);
    assert.equal((await get("/admin/tours")).status, 401);
    const listing = await get("/admin/tours", owner.cookie);
    const result = await Promise.all(listing.data.items.map((item) => put("/admin/tours/" + item._id, { action: "approve" }, owner.cookie)));
    assert.deepEqual(result.map((entry) => entry.status).sort(), [200, 409]);
  });
  await t.test("live streams require authentication and isolate private events", async () => {
    assert.equal((await get("/events")).status, 401);
    const member = await post("/user/login", { identifier: secondUser.email, password: secondUser.password });
    const another = await post("/user/login", { identifier: "goals@example.test", password: regularUser.password });
    const sockets = [];
    async function connectStream(cookie) {
      const controller = new AbortController();
      sockets.push(controller);
      const response = await fetch(host + "/api/events", { headers: { Cookie: cookie }, signal: controller.signal });
      assert.equal(response.status, 200);
      assert.match(response.headers.get("content-type"), /text\/event-stream/);
      const reader = response.body.getReader();
      await reader.read();
      return async () => new TextDecoder().decode((await reader.read()).value);
    }
    try {
      const [readOwner, readMember, readOther] = await Promise.all([owner.cookie, member.cookie, another.cookie].map(connectStream));
      const pending = Promise.all([readOwner(), readMember()]);
      const ticket = await post("/user/tickets", { category: "account", subject: "Live fixture", description: "Private" }, member.cookie);
      assert.equal(ticket.status, 201);
      const frames = await pending;
      for (const frame of frames) assert.equal(frame, 'event: change\ndata: ["support"]\n\n');
      const other = readOther();
      const { publish } = require("../services/events");
      publish(["gym"], undefined, { global: true });
      assert.equal(await other, 'event: change\ndata: ["gym"]\n\n');
    } finally {
      sockets.forEach((socket) => socket.abort());
    }
  });
});
