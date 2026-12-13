const { timezone } = require("./config");
const { fail } = require("./validation");
const dayMs = 86400000;
const renewalWindowMs = 7 * dayMs;
const formatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
});

function dayAt(date = new Date()) {
  return formatter.format(date);
}

function dateKey(value) {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) fail(400, "Use a valid YYYY-MM-DD date");
  const date = new Date(value + "T00:00:00Z");
  if (!Number.isFinite(+date) || date.toISOString().slice(0, 10) !== value) fail(400, "Use a valid YYYY-MM-DD date");
  return value;
}

function shiftDay(key, days) {
  return new Date(+new Date(key + "T00:00:00Z") + days * dayMs).toISOString().slice(0, 10);
}

function timestamp(value) {
  if (typeof value !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d(?::\d\d(?:\.\d{1,3})?)?(?:Z|[+-]\d\d:\d\d)$/.test(value)) {
    fail(400, "Use a check-in timestamp with a timezone offset");
  }
  dateKey(value.slice(0, 10));
  const date = new Date(value);
  if (!Number.isFinite(+date) || date > new Date()) fail(400, "Check-in time must be valid and cannot be in the future");
  return date;
}

function activeAt(date = new Date()) {
  return { startsAt: { $lte: date }, expiresAt: { $gt: date }, $or: [{ revokedAt: null }, { revokedAt: { $gt: date } }] };
}

function membershipStatus(record, now = new Date()) {
  if (!record) return "none";
  if (record.revokedAt && record.revokedAt <= now) return "revoked";
  if (record.expiresAt <= now) return "expired";
  if (record.startsAt > now) return "upcoming";
  return +record.expiresAt - +now <= renewalWindowMs ? "expiring" : "active";
}

module.exports = { dayAt, dayMs, renewalWindowMs, dateKey, shiftDay, timestamp, activeAt, membershipStatus };
