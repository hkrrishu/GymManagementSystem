const { Attendance, Membership } = require("../models");
const { timezone } = require("../utils/config");
const { dayAt, dateKey, dayMs, shiftDay } = require("../utils/dates");
const { openingRules } = require("./attendanceProgress");

const wallClock = new Intl.DateTimeFormat("en-GB", {
  timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
});

function wallTime(instant) {
  const parts = Object.fromEntries(wallClock.formatToParts(instant).map(({ type, value }) => [type, value]));
  return Date.parse(`${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
}

function localTime(day, time, closing = false) {
  const wall = Date.parse(day + "T" + time + ":00Z");
  const candidates = [-dayMs * 2, 0, dayMs * 2].map((delta) => {
    const sample = wall + delta;
    return wall - (wallTime(sample) - sample);
  }).sort((a, b) => a - b);
  const exact = candidates.filter((instant) => wallTime(instant) === wall);
  // A repeated hour spans both offsets. A skipped hour moves forward across the gap.
  if (exact.length) return closing ? exact.at(-1) : exact[0];
  return candidates.find((instant) => wallTime(instant) > wall) ?? candidates.at(-1);
}

async function attendanceMonth(userId, requestedMonth) {
  const now = new Date();
  const today = dayAt(now);
  const month = requestedMonth === undefined ? today.slice(0, 7) : requestedMonth;
  const first = dateKey(typeof month === "string" ? month + "-01" : null);
  const start = Date.parse(first);
  const next = new Date(start);
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = new Date(+next - dayMs).toISOString().slice(0, 10);
  const [items, memberships, [schedules, closures]] = await Promise.all([
    Attendance.find({ userId, attendanceDate: { $gte: first, $lte: last } })
      .select("attendanceDate checkedInAt").sort({ attendanceDate: 1 }).lean(),
    Membership.find({ userId, startsAt: { $lt: new Date(+next + dayMs) }, expiresAt: { $gt: new Date(start - dayMs) } })
      .select("startsAt expiresAt revokedAt").lean(),
    openingRules(first, last),
  ]);
  const checkIns = new Map(items.map((item) => [item.attendanceDate, item.checkedInAt]));
  const periods = memberships.map(({ startsAt, expiresAt, revokedAt }) =>
    ({ start: +startsAt, end: Math.min(+expiresAt, revokedAt ? +revokedAt : Infinity) }));
  const days = [];
  const boundaries = [localTime(shiftDay(today, 1), "00:00")];
  let schedule;
  let scheduleIndex = 0;

  function describe(date, weekday) {
    if (checkIns.has(date)) return { status: "present", checkedInAt: checkIns.get(date) };
    if (date > today) return { status: "future" };
    const closure = closures.find(({ starts, ends }) => starts <= date && ends >= date);
    if (closure) return { status: "closed", detail: closure.title };
    if (!schedule) return { status: "unknown" };
    const hours = schedule.hours.find((entry) => entry.weekday === weekday);
    if (!hours) return { status: "closed" };
    const opens = localTime(date, hours.opens);
    const closes = localTime(date, hours.closes, true);
    if (closes <= opens) return { status: "closed" };
    const valid = periods.filter((period) => Math.max(period.start, opens) < Math.min(period.end, closes));
    if (!valid.length) return { status: "uncovered" };
    if (+now >= closes) return { status: "absent" };
    if (date === today) {
      boundaries.push(opens, closes);
      for (const period of valid) boundaries.push(Math.max(period.start, opens), Math.min(period.end, closes));
      if (+now < opens) return { status: "before-open", opensAt: new Date(opens) };
      if (valid.some((period) => period.start <= +now && +now < period.end)) return { status: "awaiting-check-in" };
    }
    return { status: "uncovered" };
  }

  for (let instant = start; instant < +next; instant += dayMs) {
    const day = new Date(instant);
    const date = day.toISOString().slice(0, 10);
    while (scheduleIndex < schedules.length && schedules[scheduleIndex].starts <= date) schedule = schedules[scheduleIndex++];
    days.push({ date, ...describe(date, day.getUTCDay()) });
  }
  const refreshAt = new Date(Math.min(...boundaries.filter((instant) => instant > +now)));
  return { items, days, month, today, timezone, total: items.length, serverNow: now, refreshAt };
}

module.exports = { attendanceMonth };
