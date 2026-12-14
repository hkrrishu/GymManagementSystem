window.mountAttendanceCalendar = async function mountAttendanceCalendar(host, initialToday, { api, state, onLive, compact = false }) {
  const { $, icon, dateKey, time, empty } = Gym;
  let month = state.month || initialToday.slice(0, 7);
  let request;
  const monthText = new Intl.DateTimeFormat("en-IN", { month: "long", year: "numeric", timeZone: "UTC" });

  async function load(focus) {
    request?.abort();
    request = new AbortController();
    const signal = request.signal;
    host.setAttribute("aria-busy", "true");
    try {
      const data = await api("/attendance/month?month=" + encodeURIComponent(month), { signal });
      if (signal.aborted) return;
      const first = new Date(month + "-01T00:00:00Z");
      const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
      const offset = (first.getUTCDay() + 6) % 7;
      const days = new Map(data.items.map((row) => [row.attendanceDate, row]));
      const headings = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((name) => '<span class="weekday">' + name + "</span>").join("");
      const cells = Array.from({ length: last }, (_, index) => {
        const day = index + 1;
        const key = month + "-" + String(day).padStart(2, "0");
        const classes = "calendar-day" + (key === data.today ? " today" : "") + (key > data.today ? " future" : "");
        const current = key === data.today ? ' aria-current="date"' : "";
        return days.has(key)
          ? `<button type="button" class="${classes} marked" data-day="${key}" aria-pressed="false"${current} aria-label="${dateKey(key)}, attended">${day}<span class="status-dot"></span></button>`
          : `<span class="${classes}"${current} aria-label="${dateKey(key)}">${day}</span>`;
      }).join("");
      const summary = compact ? "" : " · " + data.total + (data.total === 1 ? " visit" : " visits");
      host.innerHTML = `<div class="calendar-top"><div><h2>Attendance calendar</h2><p class="muted">${monthText.format(first)}${summary}</p></div>
        <div><button type="button" class="icon-button" data-shift="-1" aria-label="Previous month">${icon("chevron-left")}</button>
        <button type="button" class="icon-button" data-shift="1" aria-label="Next month">${icon("chevron-right")}</button></div></div>
        <div class="calendar-grid" aria-label="${monthText.format(first)}">${headings}${'<span aria-hidden="true"></span>'.repeat(offset)}${cells}</div>
        <p class="calendar-result" aria-live="polite">${data.total ? "Select a green date to see your check-in time." : "No visits recorded this month."}</p>`;
      if (focus) $("[data-shift='" + focus + "']", host).focus();
      for (const button of Gym.all("[data-day]", host)) {
        button.addEventListener("click", () => {
          for (const active of Gym.all("[aria-pressed=true]", host)) {
            active.classList.remove("selected");
            active.setAttribute("aria-pressed", "false");
          }
          button.classList.add("selected");
          button.setAttribute("aria-pressed", "true");
          const record = days.get(button.dataset.day);
          $(".calendar-result", host).textContent = dateKey(record.attendanceDate) + " · " + time(record.checkedInAt, data.timezone) + " (" + data.timezone + ")";
        });
      }
    } catch (error) {
      if (!signal.aborted) {
        host.innerHTML = empty("Calendar unavailable", error.message) + '<button type="button" class="button secondary mt-2" data-retry>Retry</button>';
      }
    } finally {
      if (!signal.aborted) host.removeAttribute("aria-busy");
    }
  }

  host.addEventListener("click", (event) => {
    const shift = event.target.closest("[data-shift]")?.dataset.shift;
    if (event.target.closest("[data-retry]")) load();
    if (!shift) return;
    const value = new Date(month + "-01T00:00:00Z");
    value.setUTCMonth(value.getUTCMonth() + Number(shift));
    month = value.toISOString().slice(0, 7);
    state.month = month;
    load(shift);
  });
  onLive?.(["attendance"], () => load());
  await load();
};
