const assert = require("node:assert/strict");
const { test } = require("node:test");
const { monthRange, openingCalendar, measure } = require("../services/attendanceProgress");

test("schedule versions and holidays preserve streaks, while corrections and misses break them", () => {
  const schedules = [
    { starts: "2026-01-01", hours: [1, 2, 3, 4, 5].map((weekday) => ({ weekday })) },
    { starts: "2026-02-01", hours: [{ weekday: 1 }] },
  ];
  const holidays = [{ starts: "2026-01-07", ends: "2026-01-07" }];
  const open = openingCalendar("2026-01-05", "2026-01-12", schedules, holidays);
  assert.deepEqual(open, ["2026-01-05", "2026-01-06", "2026-01-08", "2026-01-09", "2026-01-12"]);
  const visits = [...open.slice(0, 4), "2026-01-10"].sort();
  assert.equal(measure(open, visits, "2026-01-12", {}).current, 4);
  assert.equal(measure(open, visits, "2026-01-13", {}).current, 0);
  assert.equal(measure(open, visits.filter((day) => day !== "2026-01-08"), "2026-01-12", {}).longest, 2);
  assert.deepEqual(openingCalendar("2026-02-01", "2026-02-08", schedules, []), ["2026-02-02"]);
  assert.throws(() => monthRange("2026-13"), { status: 400 });
});
