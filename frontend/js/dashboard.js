Gym.pages.dashboard = async function memberSection(context) {
  const {
    $, api, content: main, route, state, signal, toast, animate, onLive,
  } = context;
  const { esc, icon, date, status, empty, pageHead, field, busy, feedback, paymentTable, attendanceTable, pagination } = Gym;
  const profile = route.selected === "/profile.html";
  let timezone;

  function trainingPanel(rows) {
    return `<section class="panel" data-tone="training"><div class="panel-head"><h2>Personal training</h2><a class="text-link semantic-text" href="/trainers.html">Browse trainers ${icon("arrow-up-right")}</a></div>
      ${rows.length ? '<ul class="activity-list">' + rows.map((row) => `<li><span class="avatar semantic-icon">${icon("dumbbell")}</span><div><strong>${esc(row.trainerName)}</strong>
      <small>${esc(row.trainerId?.specialization || "Personal training")}</small></div>${status(row.status)}</li>`).join("") + "</ul>"
        : empty("No trainer selected", "Explore trainers and request a training slot.", "dumbbell")}</section>`;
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
    ["Memberships", "ticket", "/membership.html#my-memberships"],
    ["Payments", "wallet", "/profile.html#payment-history"],
    ["Support", "circle-help", "/support.html"],
  ];
  const dateHeading = new Intl.DateTimeFormat("en-GB", { dateStyle: "full", timeZone: "UTC" });
  const fullDate = (key) => dateHeading.format(new Date(key + "T00:00:00Z"));
  main.innerHTML = `<div class="member-dashboard">
    <header class="member-dashboard-head"><div><h1>Welcome back, ${esc(data.user.name.trim().split(/\s+/)[0])}</h1>
      <p><time datetime="${data.today}" data-dashboard-date>${fullDate(data.today)}</time></p></div>
      <button type="button" class="icon-button" id="member-notices" aria-label="Notifications">${icon("bell")}
      <span id="notice-count" aria-live="polite" hidden></span></button></header>
    <div class="member-dashboard-pair">
      <section class="panel member-membership" id="membership-period"></section>
      <section class="panel member-workout"><h2>Today’s workout</h2><div data-workout aria-live="polite"><div class="skeleton"></div></div></section>
    </div>
    <div class="member-dashboard-metrics">
      <article class="panel metric semantic-metric" data-tone="info">${icon("calendar-check")}<strong data-monthly-visits data-count="${data.monthAttendance}">${data.monthAttendance}</strong><span>Monthly visits</span></article>
      <article class="panel metric semantic-metric" data-tone="warning">${icon("flame")}<strong data-current-streak>—</strong><span>Current streak</span></article>
      <article class="panel metric semantic-metric" data-tone="training">${icon("trophy")}<strong data-best-streak>—</strong><span>Best streak</span></article>
    </div>
    <div class="member-dashboard-pair member-dashboard-lower">
      <section class="panel" id="member-calendar" aria-label="Attendance calendar"><div class="skeleton"></div></section>
      <div class="member-dashboard-side">
        <section class="panel member-goal"><div class="panel-head"><h2>Monthly goal</h2>
          <button type="button" class="text-link" data-attendance-details>Goals &amp; achievements</button></div>
          <div class="member-goal-ring" role="progressbar" aria-label="Monthly attendance goal" data-goal-progress>
            <div class="member-goal-center"><strong data-goal-percent>—</strong><small class="muted" data-goal-count></small></div>
          </div><p class="muted" data-goal-message></p></section>
        <section class="panel member-training" data-tone="training"><h2>Personal training</h2><div data-training-summary><div class="skeleton"></div></div></section>
      </div>
    </div>
    <nav class="member-shortcuts" aria-label="Dashboard shortcuts">${shortcuts.map(([title, glyph, href]) =>
      `<a href="${href}">${icon(glyph)}<span>${title}</span></a>`).join("")}</nav>
    <details class="member-gym-updates"><summary>Gym updates</summary><div id="gym-updates" class="mt-3"></div></details>
  </div>`;

  const membershipHost = $("#membership-period");
  const workoutHost = $("[data-workout]");
  const trainingHost = $("[data-training-summary]");
  const dayMs = 86400000;
  let current = data;
  let clockStart = performance.now();
  let previousMarkup;
  let workout;
  let checkingIn = false;
  let trainingAccount;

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
    const markup = `<div class="panel-head"><h2>Membership</h2>${status(label)}</div><h3>${esc(planName)}</h3>
      ${plan && !pendingOnly ? `<p class="member-days"><strong>${remaining}</strong> ${remaining === 1 ? "day" : "days"} left</p>
        <div class="progress" role="progressbar" aria-label="Membership time remaining" aria-valuenow="${percent}"><span style="--progress:${percent}%"></span></div>
        <div class="member-membership-footer"><span>${active ? "Expires" : revoked ? "Original expiry" : "Expired on"} ${date(plan.expiresAt, timezone)}</span>
        <a class="text-link" href="/membership.html#my-plan">View membership ${icon("arrow-right")}</a></div>` :
        `<div class="member-membership-footer"><p>${pendingOnly ? "Your plan starts after payment approval." : "Choose a plan to start checking in."}</p>
        <a class="text-link" href="${pendingOnly ? "/membership.html#pending-cash" : "/membership.html#catalogue"}">${pendingOnly ? "View request" : "View membership"} ${icon("arrow-right")}</a></div>`}
      ${pending && active ? '<p class="member-pending-summary">Cash renewal awaiting approval <a href="/membership.html#pending-cash" class="text-link">View request</a></p>' : ""}`;
    if (previousMarkup !== markup) {
      membershipHost.dataset.tone = Gym.statusTone(label);
      membershipHost.innerHTML = markup;
      previousMarkup = markup;
    }
    return active;
  }

  function drawWorkout(eligible = workout?.eligible) {
    if (!workout) return;
    const { record } = workout;
    const allowed = workout.eligible && eligible;
    workoutHost.dataset.tone = record ? "success" : allowed ? "info" : "neutral";
    const summary = record
      ? `<div class="workout-status">${icon("check-circle")}<h3 tabindex="-1">Checked in</h3></div>
        <p>Attendance recorded at ${Gym.time(record.checkedInAt, workout.timezone)}.</p>
        <a class="button secondary" href="#member-calendar">View attendance</a>`
      : allowed
        ? `<div class="workout-status">${icon("scan-line")}<h3>Ready to check in</h3></div>
          <p>Record your visit at the gym.</p><button type="button" class="button primary" data-dashboard-check-in>Check in to gym</button>`
        : `<div class="workout-status">${icon("clock")}<h3>Check-in unavailable</h3></div>
          <p>An active membership is required.</p><a class="text-link" href="/membership.html">View memberships</a>`;
    workoutHost.innerHTML = summary + '<p class="muted workout-error" data-workout-error role="alert" hidden></p>';
  }

  async function refreshWorkout() {
    try {
      const result = await api("/attendance/eligibility");
      if (signal.aborted || checkingIn) return;
      workout = result;
      const stamp = $("[data-dashboard-date]");
      stamp.dateTime = workout.today;
      stamp.textContent = fullDate(workout.today);
      drawWorkout(drawMembership());
    } catch (error) {
      if (!signal.aborted && !workout) {
        workoutHost.innerHTML = '<p class="muted">' + esc(error.message) + '</p><button type="button" class="button secondary" data-retry-workout>Retry</button>';
      }
    }
  }

  workoutHost.addEventListener("click", async (event) => {
    if (event.target.closest("[data-retry-workout]")) return refreshWorkout();
    const button = event.target.closest("[data-dashboard-check-in]");
    if (!button || checkingIn) return;
    checkingIn = true;
    try {
      const result = await busy(button, () => api("/attendance/check-in", { method: "POST" }));
      if (signal.aborted) return;
      workout = { ...workout, record: result.record };
      drawWorkout();
      $("h3", workoutHost)?.focus({ preventScroll: true });
      if (!result.alreadyMarked) toast("Attendance recorded");
    } catch (error) {
      if (signal.aborted) return;
      if (error.status === 403) {
        checkingIn = false;
        await refreshWorkout();
      }
      const message = $("[data-workout-error]", workoutHost);
      if (message) {
        message.textContent = error.message;
        message.hidden = false;
      }
    } finally { checkingIn = false; }
  });

  function drawTraining() {
    if (!trainingAccount) return;
    const { items, timezone: trainingTimezone } = trainingAccount;
    const assignment = items.find((row) => row.status === "active") || items.find((row) => row.status === "upcoming");
    const pending = items.find((row) => ["pending", "approved", "cash-pending", "processing"].includes(row.status));
    const display = assignment || pending;
    if (!display) {
      trainingHost.innerHTML = '<p class="muted">No active personal trainer</p><a class="text-link" href="/trainers.html">Explore trainers ' + icon("arrow-right") + '</a>';
      return;
    }
    const link = pending?.status === "approved" ? "Complete payment" : pending ? "View training request" : "View training";
    const days = assignment?.status === "active" ? Math.max(0, Math.ceil((Date.parse(assignment.expiresAt) - Date.parse(trainingAccount.serverNow)) / dayMs)) : 0;
    const trainingStatus = (row) => status(row.status === "approved" ? "awaiting-payment" : row.status);
    trainingHost.innerHTML = `<div class="member-training-name"><strong>${esc(display.trainerName)}</strong>${trainingStatus(display)}</div>
      <p class="muted">${Gym.trainingDays(display.workingDays)} · ${Gym.trainingTime(display.slotStart, true)}</p>
      ${assignment ? '<p class="muted">' + (assignment.status === "upcoming" ? "Starts " + date(assignment.startsAt, trainingTimezone) :
        days + (days === 1 ? " day left" : " days left")) + '</p>' : ""}
      ${assignment && pending ? '<p class="muted">Renewal · ' + trainingStatus(pending) + '</p>' : ""}
      <a class="text-link" href="/trainers.html#my-training">${link} ${icon("arrow-right")}</a>`;
  }

  async function refreshTraining() {
    try {
      const result = await api("/trainers/mine");
      if (signal.aborted) return;
      trainingAccount = result;
      drawTraining();
    } catch (error) {
      if (!signal.aborted && !trainingAccount) {
        trainingHost.innerHTML = '<p class="muted">' + esc(error.message) + '</p><a class="text-link" href="/trainers.html">View trainers</a>';
      }
    }
  }

  let eligible = drawMembership();
  const timer = setInterval(() => {
    const active = drawMembership();
    if (active !== eligible) {
      eligible = active;
      if (!active && !checkingIn) drawWorkout(false);
      else refreshWorkout();
    }
  }, 1000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  onLive(["membership", "finance", "attendance"], async () => {
    current = await api("/user/dashboard");
    clockStart = performance.now();
    eligible = drawMembership();
    $("[data-monthly-visits]").textContent = current.monthAttendance;
  });
  onLive(["attendance", "membership"], refreshWorkout);
  onLive(["training", "finance", "membership"], refreshTraining);
  animate();
  await Promise.all([
    refreshWorkout(),
    refreshTraining(),
    Gym.attendanceProgress(context, data.today),
    Gym.memberUpdates(context, timezone),
    mountAttendanceCalendar($("#member-calendar"), data.today, { api, state, onLive, signal, compact: true }),
  ]);
};
