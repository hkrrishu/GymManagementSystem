Gym.pages.dashboard = async function memberSection({
  $, api, content: main, route, state, signal, toast, animate, onLive, dialog: viewDialog,
}) {
  const { esc, icon, date, status, empty, pageHead, field, busy, feedback, paymentTable, attendanceTable, pagination } = Gym;
  const profile = route.selected === "/profile.html";
  let timezone;

  let membershipTimer;
  signal.addEventListener("abort", () => clearInterval(membershipTimer), { once: true });
  function membershipPanel(data) {
    clearInterval(membershipTimer);
    const started = performance.now();
    const hour = 3600000;
    const week = 168 * hour;
    const dateTime = (value) => new Intl.DateTimeFormat("en-IN", {
      dateStyle: "medium", timeStyle: "short", timeZone: timezone,
    }).format(new Date(value));

    function update(host) {
      const now = Date.parse(data.serverNow) + performance.now() - started;
      const upcoming = data.upcoming && Date.parse(data.upcoming.startsAt) > now ? data.upcoming : null;
      const plan = data.upcoming && !upcoming ? data.upcoming : data.membership;
      const left = plan && !plan.revokedAt ? Math.max(0, Date.parse(plan.expiresAt) - now) : 0;
      const active = !plan?.revokedAt && left > 0 && Date.parse(plan.startsAt) <= now;
      const hours = Math.ceil(left / hour);
      const label = plan?.revokedAt ? "revoked" : active ? left <= week ? "expiring" : "active" : plan ? "expired" : "none";
      const opens = upcoming ? Math.max(Date.parse(upcoming.startsAt), Date.parse(upcoming.expiresAt) - week) :
        plan ? Date.parse(plan.expiresAt) - week : 0;
      const message = upcoming ? "Renewal is scheduled. Next renewal opens " + dateTime(opens) + "." :
        active && left > week ? "Renewal opens " + dateTime(opens) + "." :
        active ? "Eligible to renew. Your new plan starts when this period ends." :
        plan ? "This membership has expired. Choose a plan to rejoin." : "Choose a plan to start checking in.";
      const content = `<div class="panel-head"><span class="micro-label">YOUR MEMBERSHIP</span>${status(label)}</div>
        <h2>${plan ? esc(plan.planName) : "No membership yet"}</h2>
        ${plan ? `<p class="validity"><strong>${Math.floor(hours / 24)} days ${hours % 24} hours</strong> remaining</p>
        <div class="progress" role="progressbar" aria-label="Membership time remaining" aria-valuenow="${Math.min(100, Math.round(left / (plan.durationDays * 24 * hour) * 100))}"><span style="--progress:${Math.min(100, Math.round(left / (plan.durationDays * 24 * hour) * 100))}%"></span></div>
        <dl class="detail-grid"><div><dt>Starts</dt><dd>${dateTime(plan.startsAt)}</dd></div><div><dt>Expires</dt><dd>${dateTime(plan.expiresAt)}</dd></div></dl>
        ${Gym.benefitsList(plan.benefits)}` : ""}
        ${upcoming ? `<div class="notice info mt-3"><strong>${esc(upcoming.planName)}</strong> ${status("upcoming")}
        <p>Starts ${dateTime(upcoming.startsAt)} · Ends ${dateTime(upcoming.expiresAt)}</p>${Gym.benefitsList(upcoming.benefits)}</div>` : ""}
        <p class="muted mt-3">${esc(message)}</p>
        ${active ? '<a class="button secondary mt-3" href="/attendance.html">Check in</a> ' : ""}
        ${!upcoming && (!active || left <= week) ? '<a class="button primary mt-3" href="/membership.html">' +
          (active ? 'Renew Membership' : 'Browse memberships') + '</a>' : ""}`;
      if (content !== host.membershipMarkup) {
        host.membershipMarkup = content;
        host.innerHTML = content;
      }
    }
    const host = $("#membership-period");
    update(host);
    membershipTimer = setInterval(() => update(host), 1000);
  }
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
    const topic = endpoint.startsWith("/attendance") ? "attendance" :
      endpoint.endsWith("/memberships") ? "membership" : "finance";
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
      <div class="columns">${editProfile(data)}<section class="panel membership-hero" id="membership-period"></section></div>
      <div class="columns"><section class="panel" id="member-calendar"><div class="skeleton"></div></section>${trainingPanel(data.trainings)}</div>
      <section class="panel"><div class="panel-head"><h2>Attendance history</h2></div><div id="attendance-history"><div class="skeleton"></div></div></section>
      <section class="panel" id="payment-history"><div class="panel-head"><h2>Payment history</h2></div><div id="payments"><div class="skeleton"></div></div></section></div>`;
    attachEdit();
    attachPhoto(data.user);
    history($("#attendance-history"), "/attendance/history", attendanceTable);
    history($("#payments"), "/user/payments", (items) => paymentTable(items, false, timezone));
  } else {
    main.innerHTML = pageHead("Welcome, " + data.user.name.split(" ")[0], "Keep track of your membership and every visit.",
      '<a class="button primary" href="/attendance.html">' + icon("scan-line") + " Check in</a>") + `<div class="stack">
      <div class="columns"><section class="panel membership-hero" id="membership-period"></section>
        <section class="panel"><div class="panel-head"><h2>Your attendance</h2>${icon("activity")}</div>
        <dl class="detail-grid"><div><dt>Visits this month</dt><dd class="text-2xl" data-live-attendance="monthAttendance" data-count="${data.monthAttendance}">${data.monthAttendance}</dd></div>
        <div><dt>All-time visits</dt><dd class="text-2xl" data-live-attendance="attendanceTotal" data-count="${data.attendanceTotal}">${data.attendanceTotal}</dd></div></dl>
        <p class="muted" data-attendance-copy>${data.attendanceTotal ? "See each recorded visit on your attendance calendar." : "Your first check-in will appear here."}</p>
        <a class="text-link mt-3" href="/profile.html">View profile ${icon("arrow-up-right")}</a></section></div>
      <div class="columns"><section class="panel" id="member-calendar"><div class="skeleton"></div></section>${trainingPanel(data.trainings)}</div>
      <section class="panel"><div class="panel-head"><h2>Recent payments</h2><a class="text-link" href="/profile.html#payment-history">Payment history ${icon("arrow-up-right")}</a></div>
      <div data-recent-payments>${paymentTable(data.payments, false, timezone)}</div></section>
      <section class="panel"><div class="panel-head"><h2>Membership history</h2></div><div id="membership-history"><div class="skeleton"></div></div></section></div>`;
    history($("#membership-history"), "/user/memberships", (items) => Gym.membershipTable(items, timezone));
  }
  main.insertAdjacentHTML("beforeend", '<section class="panel mt-3"><h2>Outstanding balances</h2><div id="member-dues"></div></section>' +
    '<section class="panel mt-3"><h2>Cash collections and refunds</h2><div id="member-finance"></div></section>');
  history($("#member-dues"), "/user/finance/dues", (rows) => Gym.table(["Plan", "Original price", "Balance", "Due", "Settlement"],
    rows.map((row) => [esc(row.planName), Gym.money(row.amountPaise), Gym.money(row.outstandingPaise), date(row.dueAt, "UTC"),
      row.outstandingPaise >= row.amountPaise ? "Unpaid" : "Partially paid"]), "No outstanding balances"));
  history($("#member-finance"), "/user/finance/entries", (rows) => Gym.table(["Reference", "Type", "Amount", "Date", "Status", "Receipt"],
    rows.map((row) => [esc(row._id), esc(row.type), Gym.money(row.amountPaise), date(row.date, timezone), status(row.status),
      row.type === "collection" && row.status === "paid" ? '<a class="text-link" href="/api/user/finance/receipts/' + esc(row._id) + '">PDF receipt</a>' : "—"]), "No cash collections or refunds"));
  if (!profile) {
    Gym.attendanceProgress({ $, api, content: main, signal, toast, onLive }, data.today);
    Gym.memberUpdates({ $, api, content: main, signal, toast, onLive, dialog: viewDialog }, timezone);
  }
  membershipPanel(data);
  const card = document.createElement("section");
  card.className = "panel membership-hero mt-3";
  const renderCard = (data) => { card.innerHTML = '<div class="panel-head"><h2>GymPulse membership card</h2>' + Gym.avatar(data.user) +
    '</div><h3>' + esc(data.user.name) + '</h3><p class="muted">Member ID · ' + esc(data.user._id) +
    '</p><p>' + esc(data.membership?.planName || "No membership") + ' · ' +
    (data.membership ? date(data.membership.expiresAt, timezone) + ' · ' + status(data.membershipStatus) : status("inactive")) +
    '</p><a class="button secondary mt-3" href="/api/user/card/' + esc(data.user._id) + '">Download membership card</a>'; };
  renderCard(data);
  $("#membership-period").after(card);
  onLive(["membership", "finance", "attendance"], async (topics) => {
    const next = await api("/user/dashboard");
    if (topics.has("membership") || topics.has("*")) {
      membershipPanel(next);
      renderCard(next);
    }
    if (!profile && (topics.has("attendance") || topics.has("*"))) {
      main.querySelectorAll("[data-live-attendance]").forEach((el) => { el.textContent = next[el.dataset.liveAttendance]; });
      $("[data-attendance-copy]").textContent = next.attendanceTotal ?
        "See each recorded visit on your attendance calendar." : "Your first check-in will appear here.";
    }
    if (!profile && (topics.has("finance") || topics.has("*"))) $("[data-recent-payments]").innerHTML = paymentTable(next.payments, false, timezone);
  });
  animate();
  mountAttendanceCalendar($("#member-calendar"), data.today, { api, signal, state, onLive });
};
