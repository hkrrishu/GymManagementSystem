const { Attendance, AttendanceGoal, GymOperation } = require("../models");
const { dayAt, dateKey, shiftDay } = require("../utils/dates");
const { fail } = require("../utils/validation");

function monthRange(value) {
  const month = value === undefined ? dayAt().slice(0, 7) : value;
  if (typeof month !== "string" || !/^\d{4}-\d{2}$/.test(month) || month < "1900-01" || month > "9998-12") fail(400, "Use a valid YYYY-MM month");
  const first = dateKey(month + "-01");
  const next = new Date(first + "T00:00:00Z");
  next.setUTCMonth(next.getUTCMonth() + 1);
  const last = new Date(+next - 86400000).toISOString().slice(0, 10);
  return { month, first, last };
}

function openingCalendar(from, to, schedules, closures) {
  const opening = [];
  let scheduleIndex = 0;
  let closureIndex = 0;
  let closedThrough = "";
  let weekdays = null;
  for (let day = from; day <= to; day = shiftDay(day, 1)) {
    while (scheduleIndex < schedules.length && schedules[scheduleIndex].starts <= day) {
      weekdays = new Set(schedules[scheduleIndex++].hours.map(({ weekday }) => weekday));
    }
    while (closureIndex < closures.length && closures[closureIndex].starts <= day) {
      const end = closures[closureIndex++].ends;
      if (end > closedThrough) closedThrough = end;
    }
    const weekday = new Date(day + "T00:00:00Z").getUTCDay();
    if (day > closedThrough && (!weekdays || weekdays.has(weekday))) opening.push(day);
  }
  return opening;
}

function openingRules(from, to) {
  return Promise.all([
    GymOperation.find({ kind: "schedule", starts: { $lte: to } }).sort({ starts: 1 }).lean(),
    GymOperation.find({ kind: "closure", starts: { $lte: to }, ends: { $gte: from } }).sort({ starts: 1 }).lean(),
  ]);
}

async function calendar(from, to) {
  const [schedules, closures] = await openingRules(from, to);
  return openingCalendar(from, to, schedules, closures);
}

function measure(opening, visits, today, monthly) {
  const visited = new Set(visits);
  const earnedStreak = {};
  let current = 0;
  let longest = 0;
  for (const day of opening) {
    if (day > today) break;
    if (visited.has(day)) {
      current += 1;
      longest = Math.max(longest, current);
      earnedStreak[current] ||= day;
    } else if (day !== today) {
      current = 0;
    }
  }
  const badge = (key, title, target, progress, earnedOn) => ({ key, title, target, progress: Math.min(target, progress), earnedOn: earnedOn || null });
  return { current, longest, badges: [
    badge("first", "First Visit", 1, visits.length, visits[0]),
    ...[7, 14, 30].map((n) => badge("streak" + n, n + "-Day Streak", n, longest, earnedStreak[n])),
    ...[50, 100].map((n) => badge("visits" + n, n + " Total Visits", n, visits.length, visits[n - 1])),
    badge("month", "Monthly Goal Achieved", monthly.target || 20, monthly.completed, monthly.earnedOn),
  ] };
}

async function overview(userId, range) {
  const today = dayAt();
  const { month, first, last } = range;
  const [visits, goal] = await Promise.all([
    Attendance.find({ userId, attendanceDate: { $lte: today } }).distinct("attendanceDate"),
    AttendanceGoal.findOne({ userId, month }).lean(),
  ]);
  visits.sort();
  const [opening, openingInMonth] = await Promise.all([
    visits[0] ? calendar(visits[0], today) : [],
    calendar(first, last),
  ]);
  const visitDays = new Set(visits);
  const completedDays = openingInMonth.filter((day) => visitDays.has(day));
  const target = goal?.target ?? Math.min(20, openingInMonth.length);
  const completed = completedDays.length;
  const monthly = {
    month, target, completed, remaining: Math.max(0, target - completed),
    percentage: target ? Math.min(100, Math.round(completed * 100 / target)) : 0,
    openingDays: openingInMonth.length, editable: month >= today.slice(0, 7),
    earnedOn: target && completed >= target ? completedDays[target - 1] : null,
  };
  return { ...measure(opening, visits, today, monthly), monthly };
}

module.exports = { monthRange, openingCalendar, openingRules, calendar, measure, overview };
