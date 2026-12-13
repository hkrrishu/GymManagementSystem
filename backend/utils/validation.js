const mongoose = require("mongoose");

function fail(status, message) {
  throw Object.assign(new Error(message), { status });
}

function text(value, label, max, optional = false) {
  if (optional && (value === undefined || value === "")) return "";
  if (typeof value !== "string" || !value.trim() || value.trim().length > max) {
    fail(400, label + " must contain 1–" + max + " characters");
  }
  return value.trim();
}

function email(value) {
  const address = text(value, "Email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(address)) fail(400, "Enter a valid email address");
  return address;
}

function phone(value) {
  const number = text(value, "Mobile number", 16).replace(/[ -]/g, "");
  if (!/^(?:\+91)?[6-9]\d{9}$/.test(number)) fail(400, "Enter a valid Indian mobile number");
  return number.slice(-10);
}

function password(value) {
  if (typeof value !== "string" || value.trim().length < 8 || Buffer.byteLength(value) > 72) {
    fail(400, "Use a password with at least 8 characters and at most 72 bytes");
  }
  return value;
}

function id(value) {
  if (!mongoose.isObjectIdOrHexString(value)) fail(400, "Invalid record ID");
  return value;
}

function integer(value, label, min, max) {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    fail(400, label + " must be a whole number between " + min + " and " + max);
  }
  return value;
}

function active(value) {
  if (value === undefined) return true;
  if (typeof value !== "boolean") fail(400, "Invalid status");
  return value;
}

function imageUrl(value) {
  const raw = text(value, "Image URL", 1024, true);
  if (!raw) return "";
  let url;
  try { url = new URL(raw); } catch { fail(400, "Enter a valid HTTPS image URL"); }
  const host = url.hostname;
  if (url.protocol !== "https:" || url.username || url.password || url.port ||
      !host.includes(".") || /(?:^|\.)(localhost|local|internal|test|invalid)$/.test(host) ||
      /^[\d.]+$/.test(host) || host.endsWith(".")) {
    fail(400, "Enter a public HTTPS image URL");
  }
  return url.href;
}

function search(value) {
  const query = text(value, "Search", 80, true);
  return new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i");
}

function paging(query) {
  const page = integer(query.page === undefined ? 1 : Number(query.page), "Page", 1, 10000);
  const limit = integer(query.limit === undefined ? 20 : Number(query.limit), "Limit", 1, 100);
  return { page, limit };
}

async function paginated(model, filter, query, sort, populate) {
  const { page, limit } = paging(query);
  const rows = model.find(filter).sort(sort).skip((page - 1) * limit).limit(limit);
  if (populate) rows.populate(populate);
  const [items, total] = await Promise.all([rows.lean(), model.countDocuments(filter)]);
  return { items, page, limit, total };
}

module.exports = { fail, text, email, phone, password, id, integer, active, imageUrl, search, paging, paginated };
