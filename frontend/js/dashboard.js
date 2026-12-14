Gym.pages.dashboard = async function memberSection(context) {
  const {
    $, api, content: main, route, state, signal, toast, animate, onLive,
  } = context;
  const { esc, icon, date, status, empty, pageHead, field, busy, feedback, paymentTable, attendanceTable, pagination } = Gym;
  const profile = route.selected === "/profile.html";
  let timezone;

  function trainingPanel(rows) {
    return `<section class="panel"><div class="panel-head"><h2>Personal training</h2><a class="text-link" href="/trainers.html">Browse trainers ${icon("arrow-up-right")}</a></div>
      ${rows.length ? '<ul class="activity-list">' + rows.map((row) => `<li><span class="avatar">${icon("dumbbell")}</span><div><strong>${esc(row.trainerName)}</strong>
      <small>${esc(row.trainerId?.specialization || "Personal training")}</small></div>${status(row.status)}</li>`).join("") + "</ul>"
        : empty("No trainer selected", "Explore trainers and register your interest in coaching.", "dumbbell")}</section>`;
  }

  async function history(container, endpoint, render) {
    let request;
    async function load(page, focus = true) {
      if (request?.page === page) return;
      request?.controller.abort();
      const controller = new AbortController();
      request = { page, controller };
      const pending = AbortSignal.any([signal, controller.signal]);
      state[endpoint] = page;
      container.setAttribute("aria-busy", "true");
      try {
        const data = await api(endpoint + "?page=" + page, { signal: pending });
        container.innerHTML = render(data.items, timezone) + pagination(data, "page-history");
        if (focus && page > 1) $("table", container)?.closest("[tabindex]")?.focus();
      } catch (error) {
        if (pending.aborted) return;
        container.innerHTML = empty("History unavailable", error.message) + '<button class="button secondary mt-2" data-action="page-history" data-number="' + page + '">Retry</button>';
      } finally {
        if (request?.controller === controller) {
          request = undefined;
          container.removeAttribute("aria-busy");
        }
      }
    }
    container.addEventListener("click", (event) => {
      const control = event.target.closest("[data-action=page-history]");
      if (control) load(Number(control.dataset.number));
    });
    const topic = endpoint.startsWith("/attendance") ? "attendance" : "finance";
    onLive([topic], () => load(state[endpoint] || 1, false));
    await load(state[endpoint] || 1);
  }

  function editProfile(data) {
    const user = data.user;
    return `<section class="panel"><div class="panel-head"><h2>Personal information</h2>${Gym.avatar(user)}</div>
      <form id="profile-form" class="stack">
      ${field("name", "Full name", user.name, "text", { required: "", maxlength: 80, autocomplete: "name" })}
      ${field("email", "Email", user.email, "email", { required: "", maxlength: 254, autocomplete: "email" })}
      ${field("phone", "Indian mobile number", user.phone, "tel", { required: "", maxlength: 16, autocomplete: "tel" })}
      ${field("emergencyName", "Emergency contact name", user.emergencyName, "text", { maxlength: 80 })}
      ${field("emergencyRelationship", "Emergency contact relationship", user.emergencyRelationship, "text", { maxlength: 50 })}
      ${field("emergencyPhone", "Emergency contact mobile", user.emergencyPhone, "tel")}
      ${field("birthDate", "Date of birth (optional)", user.birthDate, "date", { max: data.today })}
      <div class="form-feedback" data-feedback role="alert" hidden></div><div class="notice success" id="profile-notice" role="status" hidden></div>
      <div class="form-actions"><button class="button primary" type="submit">Save profile ${icon("check")}</button></div></form>
      <form id="photo-form" class="stack mt-3"><label class="field"><span>Profile photo (up to 2 MB)</span><input type="file" name="photo" accept="image/jpeg,image/png,image/webp" required></label>
      <div class="form-feedback" data-feedback role="alert" hidden></div><div class="form-actions">
      <button class="button primary">Upload photo</button><button type="button" class="button secondary" id="remove-photo">Remove photo</button></div></form></section>`;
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
        notice.innerHTML = icon("check-circle") + " Profile updated";
        notice.hidden = false;
        toast("Profile updated");
      } catch (error) { feedback(form, error.message); }
    });
  }

  function attachPhoto(user) {
    const form = $("#photo-form");
    async function change(method, button) {
      feedback(form);
      try {
        const result = await busy(button, () => api("/user/photo", { method, ...(method === "PUT" ? { body: form.elements.photo.files[0] } : {}) }));
        user.photoUrl = result.photoUrl ? result.photoUrl + "?v=" + Date.now() : null;
        $(".profile-avatar", form.parentElement).outerHTML = Gym.avatar(user);
        document.querySelector(".workspace-top .avatar").outerHTML = Gym.avatar(user);
        form.reset();
        toast(method === "PUT" ? "Photo updated" : "Photo removed");
      } catch (error) { feedback(form, error.message); }
    }
    form.addEventListener("submit", (event) => { event.preventDefault(); change("PUT", event.submitter); });
    $("#remove-photo").addEventListener("click", (event) => change("DELETE", event.currentTarget));
  }

  const data = await api("/user/dashboard");
  timezone = data.timezone;
  if (profile) {
    main.innerHTML = pageHead("My profile", "Manage your account and review your gym activity.") + `<div class="stack">
      <div class="columns">${editProfile(data)}${trainingPanel(data.trainings)}</div>
      <section class="panel"><div class="panel-head"><h2>Attendance history</h2></div><div id="attendance-history"><div class="skeleton"></div></div></section>
      <section class="panel" id="payment-history"><div class="panel-head"><h2>Payment history</h2></div><div id="payments"><div class="skeleton"></div></div></section></div>`;
    attachEdit();
    attachPhoto(data.user);
    await Promise.all([
      history($("#attendance-history"), "/attendance/history", attendanceTable),
      history($("#payments"), "/user/payments", (items) => paymentTable(items, false, timezone)),
    ]);
    return;
  }

  const shortcuts = [
    ["My memberships", "ticket", "/membership.html#my-memberships"],
    ["Explore trainers", "dumbbell", "/trainers.html"],
    ["Payment history", "wallet", "/profile.html#payment-history"],
    ["Get support", "circle-help", "/support.html"],
  ];
  main.innerHTML = `<section class="panel member-dashboard">
    <header class="member-dashboard-head"><div><h1>Welcome, ${esc(data.user.name.trim().split(/\s+/)[0])} <span aria-hidden="true">👋</span></h1>
      <p>Ready for your next workout?</p></div>
      <button type="button" class="icon-button" id="member-notices" aria-label="Notifications">${icon("bell")}
      <span id="notice-count" aria-live="polite" hidden></span></button></header>
    <section class="panel member-membership" id="membership-period"></section>
    <div id="member-check-in"></div>
    <div class="member-dashboard-metrics">
      <article class="panel metric">${icon("calendar-check")}<strong data-monthly-visits data-count="${data.monthAttendance}">${data.monthAttendance}</strong><span>Monthly visits</span></article>
      <article class="panel metric">${icon("flame")}<strong data-current-streak>—</strong><span>Current streak</span></article>
      <article class="panel metric">${icon("trophy")}<strong data-best-streak>—</strong><span>Best streak</span></article>
    </div>
    <section class="panel member-goal"><div class="panel-head"><h2>Monthly goal</h2><span data-goal-count class="muted">—</span></div>
      <div class="progress" role="progressbar" aria-label="Monthly attendance goal" data-goal-progress><span></span></div>
      <div class="member-goal-footer"><p class="muted" data-goal-message></p><button type="button" class="text-link" data-attendance-details>Goals &amp; achievements</button></div></section>
    <div class="columns member-dashboard-lower">
      <section class="panel" id="member-calendar" aria-label="Attendance calendar"><div class="skeleton"></div></section>
      <section class="panel"><h2>Quick shortcuts</h2><div class="member-shortcuts">${shortcuts.map(([title, glyph, href]) =>
        `<a href="${href}">${icon(glyph)}<span>${title}</span>${icon("chevron-right")}</a>`).join("")}</div></section>
    </div>
    <details class="panel member-gym-updates"><summary>Gym updates</summary><div id="gym-updates" class="mt-3"></div></details>
  </section>`;

  const membershipHost = $("#membership-period");
  const checkInHost = $("#member-check-in");
  const dayMs = 86400000;
  let current = data;
  let clockStart = performance.now();
  let previousMarkup;
  let previousEligibility;
  function drawMembership() {
    const now = Date.parse(current.serverNow) + performance.now() - clockStart;
    const upcoming = current.upcoming;
    const plan = upcoming && Date.parse(upcoming.startsAt) <= now ? upcoming : current.membership;
    const revoked = plan?.revokedAt && Date.parse(plan.revokedAt) <= now;
    const expiry = plan ? Date.parse(plan.expiresAt) : 0;
    const startsAt = plan ? Date.parse(plan.startsAt) : 0;
    const active = Boolean(plan && !revoked && startsAt <= now && expiry > now);
    const pending = current.pendingCash;
    const pendingOnly = pending && !active;
    const label = pendingOnly ? "pending-cash" : revoked ? "revoked" :
      active ? (expiry - now <= 7 * dayMs ? "expiring" : "active") : plan ? "expired" : "none";
    const remaining = active ? Math.ceil((expiry - now) / dayMs) : 0;
    const percent = active ? Math.min(100, Math.round(100 * (expiry - now) / (expiry - startsAt))) : 0;
    const planName = pendingOnly ? pending.planName : plan?.planName || "No membership yet";
    const markup = `<div class="panel-head"><span>YOUR MEMBERSHIP</span>${status(label)}</div><h2>${esc(planName)}</h2>
      ${plan && !pendingOnly ? `<p class="member-days"><strong>${remaining}</strong> ${remaining === 1 ? "day" : "days"} remaining</p>
        <div class="progress" role="progressbar" aria-label="Membership time remaining" aria-valuenow="${percent}"><span style="--progress:${percent}%"></span></div>
        <div class="member-membership-footer"><span>${active ? "Valid until" : revoked ? "Original expiry" : "Expired on"} ${date(plan.expiresAt, timezone)}</span>
        <a class="text-link" href="/membership.html#my-plan">View plan</a></div>` :
        `<div class="member-membership-footer"><span>${pendingOnly ? "Your plan starts after payment approval." : "Choose a plan to start checking in."}</span>
        <a class="text-link" href="${pendingOnly ? "/membership.html#pending-cash" : "/membership.html#catalogue"}">${pendingOnly ? "View request" : "Browse plans"}</a></div>`}
      ${pending && active ? '<p class="member-pending-summary">Cash renewal awaiting approval <a href="/membership.html#pending-cash" class="text-link">View request</a></p>' : ""}`;
    if (previousMarkup !== markup) {
      membershipHost.innerHTML = markup;
      previousMarkup = markup;
    }
    if (previousEligibility !== active) {
      const text = icon("scan-line") + " Check in to gym";
      checkInHost.innerHTML = active ? '<a class="button primary member-check-in" href="/attendance.html">' + text + '</a>' :
        '<button type="button" class="button secondary member-check-in" disabled aria-describedby="membership-period">' + text + '</button>';
      previousEligibility = active;
    }
  }

  drawMembership();
  const timer = setInterval(drawMembership, 1000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  onLive(["membership", "finance", "attendance"], async () => {
    current = await api("/user/dashboard");
    clockStart = performance.now();
    drawMembership();
    $("[data-monthly-visits]").textContent = current.monthAttendance;
  });
  animate();
  await Promise.all([
    Gym.attendanceProgress(context, data.today),
    Gym.memberUpdates(context, timezone),
    mountAttendanceCalendar($("#member-calendar"), data.today, { api, state, onLive, compact: true }),
  ]);
};
