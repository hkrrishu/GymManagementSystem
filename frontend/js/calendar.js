window.mountAttendanceCalendar = async function mountAttendanceCalendar(host, initialToday, { api, state, onLive, signal, compact = false }) {
  const { $, icon, dateKey, time, empty, esc, statusTone } = Gym;
  const labels = {
    present: "Present", absent: "Absent", closed: "Closed", future: "Upcoming",
    "awaiting-check-in": "Awaiting check-in", uncovered: "Outside membership",
    "before-open": "Gym opens later", unknown: "Opening hours unavailable",
  };
  const legend = ["present", "absent", "closed", "awaiting-check-in", "future", "uncovered"];
  let month = state.month || initialToday.slice(0, 7);
  let request;
  let selectedDay;
  let refreshTimer;
  const monthText = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

  async function load(focus) {
    clearTimeout(refreshTimer);
    request?.abort();
    request = new AbortController();
    const pending = AbortSignal.any([signal, request.signal]);
    const started = performance.now();
    host.setAttribute("aria-busy", "true");
    try {
      const data = await api("/attendance/month?month=" + encodeURIComponent(month), { signal: pending });
      if (pending.aborted) return;
      const first = new Date(data.month + "-01T00:00:00Z");
      const offset = (first.getUTCDay() + 6) % 7;
      if (!selectedDay?.startsWith(data.month + "-")) selectedDay = data.today.startsWith(data.month + "-") ? data.today : undefined;
      const headings = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) =>
        `<span class="weekday" aria-label="${name}">${compact ? name[0] : name}</span>`).join("");
      const cells = data.days.map(({ date, status }) => {
        const current = date === data.today ? ' aria-current="date"' : "";
        const marker = legend.includes(status) && !["future", "uncovered"].includes(status) ? '<span class="status-dot" aria-hidden="true"></span>' : "";
        return `<button type="button" class="calendar-day" data-day="${date}" data-status="${status}" data-tone="${statusTone(status)}"
          aria-pressed="${date === selectedDay}"${current} aria-label="${dateKey(date)}, ${labels[status]}">${Number(date.slice(-2))}${marker}</button>`;
      }).join("");
      const summary = compact ? "" : " · " + data.total + (data.total === 1 ? " visit" : " visits");
      const previous = `<button type="button" class="icon-button" data-shift="-1" aria-label="Previous month">${icon("chevron-left")}</button>`;
      const next = `<button type="button" class="icon-button" data-shift="1" aria-label="Next month">${icon("chevron-right")}</button>`;
      const active = document.activeElement;
      const focusedDate = host.contains(active) && active.dataset.day;
      const focusedShift = focus || (host.contains(active) && active.dataset.shift);
      host.innerHTML = (compact ? `<h2>Attendance</h2><div class="calendar-month">${previous}<span class="muted">${monthText.format(first)}</span>${next}</div>` :
        `<div class="calendar-top"><div><h2>Attendance calendar</h2><p class="muted">${monthText.format(first)}${summary}</p></div><div>${previous}${next}</div></div>`) + `
        <div class="calendar-grid" aria-label="${monthText.format(first)}">${headings}${'<span aria-hidden="true"></span>'.repeat(offset)}${cells}</div>
        <ul class="calendar-legend" aria-label="Attendance status legend">${legend.map((status) =>
          `<li data-status="${status}" data-tone="${statusTone(status)}"><span class="status-dot" aria-hidden="true"></span>${labels[status]}</li>`).join("")}</ul>
        <p class="calendar-result" aria-live="polite"></p>`;
      if (focusedShift) $(`[data-shift="${focusedShift}"]`, host)?.focus({ preventScroll: true });
      else if (focusedDate) $(`[data-day="${focusedDate}"]`, host)?.focus({ preventScroll: true });

      function showSelection() {
        const record = data.days.find(({ date }) => date === selectedDay);
        const detail = $(".calendar-result", host);
        if (!record) {
          detail.textContent = "Select a date for attendance details.";
          return;
        }
        const { date, status, checkedInAt, opensAt } = record;
        const extra = checkedInAt ? time(checkedInAt, data.timezone) : opensAt ? time(opensAt, data.timezone) : record.detail;
        detail.innerHTML = `<time datetime="${date}">${dateKey(date)}</time> · <span class="semantic-text" data-tone="${statusTone(status)}">${labels[status]}</span>${extra ? " · " + esc(extra) : ""}`;
      }

      showSelection();
      for (const button of Gym.all("[data-day]", host)) {
        button.addEventListener("click", () => {
          $('[data-day][aria-pressed="true"]', host)?.setAttribute("aria-pressed", "false");
          button.setAttribute("aria-pressed", "true");
          selectedDay = button.dataset.day;
          showSelection();
        });
      }
      const delay = Date.parse(data.refreshAt) - Date.parse(data.serverNow) - (performance.now() - started);
      refreshTimer = setTimeout(load, Math.max(1000, delay + 100));
    } catch (error) {
      if (!pending.aborted) {
        host.innerHTML = empty("Calendar unavailable", error.message) + '<button type="button" class="button secondary mt-2" data-retry>Retry</button>';
      }
    } finally {
      if (!pending.aborted) host.removeAttribute("aria-busy");
    }
  }

  signal.addEventListener("abort", () => clearTimeout(refreshTimer), { once: true });
  host.addEventListener("click", (event) => {
    const shift = event.target.closest("[data-shift]")?.dataset.shift;
    if (event.target.closest("[data-retry]")) load();
    if (!shift) return;
    const value = new Date(month + "-01T00:00:00Z");
    value.setUTCMonth(value.getUTCMonth() + Number(shift));
    const next = value.toISOString().slice(0, 7);
    if (!/^\d{4}-\d{2}$/.test(next)) return;
    month = next;
    state.month = month;
    load(shift);
  });
  onLive?.(["attendance", "membership", "gym"], () => load());
  await load();
};
