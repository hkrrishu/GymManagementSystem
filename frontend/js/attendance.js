(() => {
  const { $, api, date, time, icon, esc, busy, protect, workspace, toast, errorPanel, loginUrl } = Gym;
  const main = $("#main");

  function render(data, record, alreadyMarked = true) {
    const heading = record ? (alreadyMarked ? "Already checked in" : "Check-in recorded") : "Mark attendance";
    const action = record ? '<a class="button primary" href="/dashboard.html">' + icon("calendar-days") + " View attendance calendar</a>" :
      data.eligible ? '<button class="button primary" type="button" data-check-in>' + icon("scan-line") + " Mark Attendance</button>" :
        '<a class="button primary" href="/membership.html">Browse memberships ' + icon("arrow-right") + "</a>";
    main.innerHTML = `<section class="panel checkin-wrap">
      <span class="success-mark">${icon(record ? "check" : "scan-line")}</span><h1>${heading}</h1>
      ${record ? '<p role="status">Your visit is recorded in your attendance calendar.</p><div class="time-label">' +
        time(record.checkedInAt, data.timezone) + '</div><p>' + date(record.checkedInAt, data.timezone) + ' · ' + esc(data.timezone) + "</p>"
        : data.eligible ? '<p>Active membership · ' + esc(data.membership.planName) + '</p><p>Record today’s gym visit.</p>'
        : "<p>An active gym membership is required to check in.</p>"}
      ${action}<div id="check-in-error" class="notice mt-3" role="alert" hidden></div>
    </section>`;
    $("[data-check-in]")?.addEventListener("click", async (event) => {
      try {
        const result = await busy(event.currentTarget, () => api("/attendance/check-in", { method: "POST" }));
        render(data, result.record, result.alreadyMarked);
        $(".checkin-wrap h1").setAttribute("tabindex", "-1");
        $(".checkin-wrap h1").focus();
        if (!result.alreadyMarked) toast("Attendance recorded");
      } catch (error) {
        if (error.status === 401) { location.replace(loginUrl()); return; }
        if (error.status === 403) { render({ ...data, eligible: false }, null); return; }
        const box = $("#check-in-error");
        box.textContent = error.message;
        box.hidden = false;
      }
    });
  }

  async function init() {
    try {
      const user = await protect("user");
      if (!user) return;
      workspace(user, "/attendance.html");
      const data = await api("/attendance/eligibility");
      render(data, data.record);
    } catch (error) { errorPanel(main, error); }
  }
  init();
})();
