(() => {
  const { $, api, esc, icon, date, status, empty, pageHead, protect, workspace, field, busy, feedback, toast,
    paymentTable, attendanceTable, pagination, errorPanel } = Gym;
  const main = $("#main");
  const profile = document.body.dataset.screen === "profile";
  let timezone;

  function membershipPanel(data) {
    const plan = data.membership;
    if (!plan) return `<section class="panel membership-hero"><div class="panel-head"><h2>Membership</h2></div>
      ${empty("You don’t have a membership yet", "Choose a plan to start checking in.", "ticket")}
      <a class="button primary mt-3" href="/membership.html">Browse plans ${icon("arrow-right")}</a></section>`;
    const progress = Math.min(100, Math.round(data.remainingDays / plan.durationDays * 100));
    return `<section class="panel membership-hero">
      <div class="panel-head"><span class="micro-label">YOUR MEMBERSHIP</span>${status(data.membershipStatus)}</div>
      <h2>${esc(plan.planName)}</h2><div class="validity"><strong>${data.remainingDays}</strong> days remaining</div>
      <div class="progress" role="progressbar" aria-label="Membership time remaining" aria-valuenow="${progress}" aria-valuemin="0" aria-valuemax="100"><span style="--progress:${progress}%"></span></div>
      <dl class="detail-grid"><div><dt>Starts</dt><dd>${date(plan.startsAt, timezone)}</dd></div><div><dt>Expires</dt><dd>${date(plan.expiresAt, timezone)}</dd></div><div><dt>Duration</dt><dd>${plan.durationDays} days</dd></div></dl>
      <a class="button ${data.remainingDays ? "primary" : "secondary"}" href="${data.remainingDays ? "/attendance.html" : "/membership.html"}">${data.remainingDays ? "Check in" : "Browse memberships"} ${icon("arrow-right")}</a>
    </section>`;
  }

  function trainingPanel(rows) {
    return `<section class="panel"><div class="panel-head"><h2>Personal training</h2><a class="text-link" href="/trainers.html">Browse trainers ${icon("arrow-up-right")}</a></div>
      ${rows.length ? '<ul class="activity-list">' + rows.map((row) => `<li><span class="avatar">${icon("dumbbell")}</span><div><strong>${esc(row.trainerName)}</strong>
      <small>${esc(row.trainerId?.specialization || "Personal training")}</small></div>${status(row.status)}</li>`).join("") + "</ul>"
        : empty("No trainer selected", "Explore trainers and register your interest in coaching.", "dumbbell")}</section>`;
  }

  async function history(container, endpoint, render) {
    async function load(page) {
      container.setAttribute("aria-busy", "true");
      try {
        const data = await api(endpoint + "?page=" + page);
        container.innerHTML = render(data.items, timezone) + pagination(data, "page-history");
        if (page > 1) $("table", container)?.closest("[tabindex]")?.focus();
      } catch (error) {
        container.innerHTML = empty("History unavailable", error.message) + '<button class="button secondary mt-2" data-action="page-history" data-number="' + page + '">Retry</button>';
      } finally { container.removeAttribute("aria-busy"); }
    }
    container.addEventListener("click", (event) => {
      const control = event.target.closest("[data-action=page-history]");
      if (control) load(Number(control.dataset.number));
    });
    await load(1);
  }

  function editProfile(data) {
    const user = data.user;
    return `<section class="panel"><div class="panel-head"><h2>Personal information</h2><span class="avatar">${icon("user-round")}</span></div>
      <form id="profile-form" class="stack">
      ${field("name", "Full name", user.name, "text", { required: "", maxlength: 80, autocomplete: "name" })}
      ${field("email", "Email", user.email, "email", { required: "", maxlength: 254, autocomplete: "email" })}
      ${field("phone", "Indian mobile number", user.phone, "tel", { required: "", maxlength: 16, autocomplete: "tel" })}
      <div class="form-feedback" data-feedback role="alert" hidden></div><div class="notice success" id="profile-notice" role="status" hidden></div>
      <div class="form-actions"><button class="button primary" type="submit">Save profile ${icon("check")}</button></div></form></section>`;
  }

  function attachEdit() {
    const form = $("#profile-form");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback(form);
      const notice = $("#profile-notice");
      notice.hidden = true;
      try {
        const data = await busy(event.submitter, () => api("/user/profile", {
          method: "PUT", body: Object.fromEntries(new FormData(form)),
        }));
        form.elements.name.value = data.user.name;
        form.elements.email.value = data.user.email;
        form.elements.phone.value = data.user.phone;
        $(".top-name").textContent = data.user.name;
        $(".workspace-top .avatar").textContent = data.user.name.trim().split(/\s+/).slice(0, 2).map((word) => Array.from(word)[0]).join("").toUpperCase();
        notice.innerHTML = icon("check-circle") + " Profile updated";
        notice.hidden = false;
        toast("Profile updated");
      } catch (error) { feedback(form, error.message); }
    });
  }

  async function init() {
    try {
      const user = await protect("user");
      if (!user) return;
      workspace(user, profile ? "/profile.html" : "/dashboard.html");
      const data = await api("/user/dashboard");
      timezone = data.timezone;
      if (profile) {
        main.innerHTML = pageHead("My profile", "Manage your account and review your gym activity.") + `<div class="stack">
          <div class="columns">${editProfile(data)}${membershipPanel(data)}</div>
          <div class="columns"><section class="panel" id="member-calendar"><div class="skeleton"></div></section>${trainingPanel(data.trainings)}</div>
          <section class="panel"><div class="panel-head"><h2>Attendance history</h2></div><div id="attendance-history"><div class="skeleton"></div></div></section>
          <section class="panel" id="payment-history"><div class="panel-head"><h2>Payment history</h2></div><div id="payments"><div class="skeleton"></div></div></section></div>`;
        attachEdit();
        if (location.hash === "#payment-history") $("#payment-history").scrollIntoView();
        history($("#attendance-history"), "/attendance/history", attendanceTable);
        history($("#payments"), "/user/payments", (items) => paymentTable(items, false, timezone));
      } else {
        main.innerHTML = pageHead("Welcome, " + user.name.split(" ")[0], "Keep track of your membership and every visit.",
          '<a class="button primary" href="/attendance.html">' + icon("scan-line") + " Check in</a>") + `<div class="stack">
          <div class="columns">${membershipPanel(data)}
            <section class="panel"><div class="panel-head"><h2>Your attendance</h2>${icon("activity")}</div>
            <dl class="detail-grid"><div><dt>Visits this month</dt><dd class="text-2xl" data-count="${data.monthAttendance}">${data.monthAttendance}</dd></div>
            <div><dt>All-time visits</dt><dd class="text-2xl" data-count="${data.attendanceTotal}">${data.attendanceTotal}</dd></div></dl>
            <p class="muted">${data.attendanceTotal ? "See each recorded visit on your attendance calendar." : "Your first check-in will appear here."}</p>
            <a class="text-link mt-3" href="/profile.html">View profile ${icon("arrow-up-right")}</a></section></div>
          <div class="columns"><section class="panel" id="member-calendar"><div class="skeleton"></div></section>${trainingPanel(data.trainings)}</div>
          <section class="panel"><div class="panel-head"><h2>Recent payments</h2><a class="text-link" href="/profile.html#payment-history">Payment history ${icon("arrow-up-right")}</a></div>
          ${paymentTable(data.payments, false, timezone)}</section></div>`;
      }
      window.GymMotion?.cards(main);
      mountAttendanceCalendar($("#member-calendar"), data.today);
    } catch (error) { errorPanel(main, error); }
  }
  init();
})();
