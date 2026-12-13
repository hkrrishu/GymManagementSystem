const { Cashfree, CFEnvironment } = require("cashfree-pg");
const { fail } = require("../utils/validation");

let client;
function mode() {
  return process.env.CASHFREE_ENV === "PRODUCTION" ? "production" : "sandbox";
}
function ensureConfigured() {
  if (!process.env.CASHFREE_CLIENT_ID || !process.env.CASHFREE_CLIENT_SECRET) fail(503, "Cashfree checkout is not configured");
}
function getClient() {
  ensureConfigured();
  const { CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET } = process.env;
  if (!client) {
    const environment = mode() === "production" ? CFEnvironment.PRODUCTION : CFEnvironment.SANDBOX;
    client = new Cashfree(environment, CASHFREE_CLIENT_ID, CASHFREE_CLIENT_SECRET);
  }
  return client;
}

async function createOrder(request) {
  const provider = getClient();
  try {
    return (await provider.PGCreateOrder(request, undefined, request.order_id, { timeout: 6000 })).data;
  } catch (error) {
    if (error.response?.status === 409) return fetchOrder(request.order_id);
    console.error("Cashfree create order:", error.response?.status || error.code || "unavailable");
    fail(502, "Cashfree could not open checkout. Try again shortly.");
  }
}

async function fetchOrder(orderId) {
  const provider = getClient();
  try {
    return (await provider.PGFetchOrder(orderId, undefined, undefined, { timeout: 6000 })).data;
  } catch (error) {
    if (error.response?.status === 404) fail(404, "Cashfree order has not been created");
    fail(502, "Cashfree order verification is temporarily unavailable");
  }
}

async function fetchPayments(orderId) {
  const provider = getClient();
  try {
    return (await provider.PGOrderFetchPayments(orderId, undefined, undefined, { timeout: 6000 })).data;
  } catch {
    fail(502, "Cashfree payment verification is temporarily unavailable");
  }
}

function verifyWebhook(signature, rawBody, timestamp) {
  if (!signature || !timestamp || !rawBody) fail(400, "Missing webhook signature");
  const provider = getClient();
  try {
    return provider.PGVerifyWebhookSignature(signature, rawBody, timestamp).object;
  } catch {
    fail(401, "Invalid webhook signature");
  }
}

module.exports = { createOrder, fetchOrder, fetchPayments, verifyWebhook, mode, ensureConfigured };

module.exports.createRefund = async (orderId, refund, idempotencyKey) =>
  (await getClient().PGOrderCreateRefund(orderId, refund, undefined, idempotencyKey, { timeout: 6000 })).data;
module.exports.fetchRefund = async (orderId, refundId) =>
  (await getClient().PGOrderFetchRefund(orderId, refundId, undefined, undefined, { timeout: 6000 })).data;
