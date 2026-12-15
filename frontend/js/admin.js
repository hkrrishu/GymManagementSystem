Gym.pages.admin = async function ownerSection(context) {
  const {
    $, api, content: main, route, state, signal: viewSignal, dialog, confirm, toast, animate, onLive,
  } = context;
  const { esc, icon, date, dateKey, time, money, status, table, pagination, empty, pageHead,
    field, feedback, busy, paymentTable, attendanceTable } = Gym;
  const view = route.selected;
  if (view === "support" || view === "tours") return Gym.pages.support(context);
  if (view === "operations") return Gym.ownerOperations(context);
  if (view === "analytics") return Gym.analyticsSection(context);
  if (view === "payments") return Gym.financeSection(context);
  if (view === "trainers") return Gym.ownerTrainers(context);
  const base = "/admin/";
  state.page ??= 1;
  const memberTabs = [["all", "All members"], ["active", "Active"], ["expired", "Expired"], ["pending-cash", "Pending cash"]];
  const requestedTab = route.url.searchParams.get("tab");
  if (view === "members" && memberTabs.some(([key]) => key === requestedTab)) {
    state.memberTab = requestedTab;
    state.page = 1;
    state.q = "";
  }
  state.memberTab ??= "all";
  const cashEndpoint = base + "members/cash-requests";
  let timezone = "Asia/Kolkata";
  let listRequest;
  let items = [];
  const views = {
    members: { title: "Members", action: "Add member" },
    plans: { title: "Membership plans", copy: "Manage the plans members can purchase.", action: "Create plan" },
    attendance: { title: "Attendance", copy: "Review check-ins and manage the gym’s permanent QR code.", action: "Mark attendance" },
  };

  function action(name, label, id = "", primary = false, glyph = "") {
    return `<button type="button" class="button ${primary ? "primary" : "secondary"}" data-action="${name}" data-id="${id}">${glyph ? icon(glyph) : ""}${esc(label)}</button>`;
  }
  function activity(rows, render, label) {
    return rows.length ? '<ul class="activity-list">' + rows.map(render).join("") + "</ul>" : empty(label);
  }
  function panel(title, content, extra = "", attributes = "") {
    return `<section class="panel"${attributes}><div class="panel-head"><h2>${esc(title)}</h2>${extra}</div>${content}</section>`;
  }
  function drawDashboard(data, live = false) {
    const memberLink = "/admin.html?view=members";
    const metrics = [
      ["Registered members", data.totalMembers, "users", memberLink + "&tab=all", "plain"],
      ["Active memberships", data.activeMembers, "badge-check", memberLink + "&tab=active", "success"],
      ["Expired memberships", data.expiredMembers, "clock", memberLink + "&tab=expired", "danger"],
      ["Expiring soon", data.expiringSoon, "calendar-days", "#upcoming-expirations", "warning"],
      ["Today’s check-ins", data.attendanceToday, "scan-line", "/admin.html?view=attendance", "info"],
      ["Today’s revenue", data.todayRevenuePaise, "wallet", "/admin.html?view=payments", "success", true],
    ];
    const cards = metrics.map(([label, value, symbol, href, tone, currency]) => `<a class="panel metric dashboard-metric semantic-metric" data-tone="${tone}" href="${href}">
      ${icon(symbol)}<span>${label}</span><strong data-count="${value}" ${currency ? 'data-money="true"' : ""}>${esc(currency ? money(value) : value.toLocaleString("en-IN"))}</strong></a>`).join("");
    const pending = `<section class="panel dashboard-pending" data-tone="warning"><div>${icon("credit-card")}<h2>Pending cash approvals</h2>
      ${status("pending", data.pendingCashCount + " pending")}</div>
      <a class="button secondary" href="${memberLink}&tab=pending-cash">Review requests ${icon("arrow-right")}</a></section>`;
    const upcoming = activity(data.upcomingExpirations, (row) => `<li><span class="avatar">${icon("calendar-days")}</span>
      <div><strong>${esc(row.name)}</strong><small>${esc(row.planName)} · <time class="semantic-text" datetime="${esc(row.expiresAt)}">${date(row.expiresAt, timezone)}</time></small></div>
      ${action("view-expiring", "View", row._id)}</li>`, "No memberships expiring in the next 7 days");
    const events = [
      ...data.recentMembers.map((row) => ({ name: row.name, detail: "Registered", at: row.createdAt, icon: "user-round" })),
      ...data.recentCheckIns.map((row) => ({ name: row.userId?.name || "Member", detail: "Checked in", at: row.checkedInAt, icon: "scan-line" })),
      ...data.recentPayments.map((row) => ({ name: row.memberName || "Member", detail: "Paid " + money(row.amountPaise) + " · " + row.planName, at: row.paidAt || row.createdAt, icon: "wallet" })),
    ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
    const recent = activity(events, (row) => `<li><span class="avatar semantic-icon" data-tone="${row.icon === "scan-line" ? "info" : row.icon === "wallet" ? "success" : "neutral"}">${icon(row.icon)}</span>
      <div><strong>${esc(row.name)}</strong><small>${esc(row.detail)}</small></div><time datetime="${esc(row.at)}">${date(row.at, timezone)} · ${time(row.at, timezone)}</time></li>`, "No recent activity");
    main.innerHTML = pageHead("Dashboard", dateKey(data.today)) + `<div class="stack"><div class="metrics dashboard-metrics">${cards}</div>
      ${pending}<div class="columns dashboard-columns">${panel("Upcoming membership expirations", upcoming, '<span class="semantic-text">Next 7 days</span>', ' id="upcoming-expirations" data-tone="warning"')}
      ${panel("Recent activity", recent)}</div></div>`;
    for (const row of data.upcomingExpirations) $("[data-id='" + row._id + "']").addEventListener("click", () => memberDetail(row));
    if (!live) animate();
  }

  function filters() {
    if (view === "members") return `<form id="filters" class="member-search"><label>${icon("search")}
      <input aria-label="Search members by name or email" name="q" type="search" placeholder="Search name or email" maxlength="80"></label></form>
      <div class="member-tabs" role="group" aria-label="Filter members">${memberTabs.map(([key, title]) =>
        `<button type="button" class="member-tab" data-action="member-tab" data-tab="${key}" aria-pressed="${state.memberTab === key}">${title}${key === "pending-cash" ? ' <span id="cash-count" aria-live="polite"></span>' : ""}</button>`).join("")}</div>`;
    if (view !== "attendance") return "";
    return `<form class="toolbar" id="filters"><label>${icon("search")}<input aria-label="Search attendance" name="q" type="search" placeholder="Search name or email" maxlength="80"></label>
      <label><span class="sr-only">Filter by date</span><input type="date" name="date"></label><button type="button" class="button secondary" data-action="today">Today</button>
      <button type="button" class="button secondary" data-action="all-dates">All dates</button><button type="submit" class="button secondary">Apply filters</button></form>`;
  }

  function cashCards(data) {
    if (!data.items.length) return '<p class="member-tab-empty">' + (state.q ? "No matching cash requests." : "No pending cash requests.") + '</p>';
    return '<div class="cash-request-list">' + data.items.map((row) => {
      const member = row.userId || { name: row.memberName || "Member" };
      const requested = date(row.createdAt, timezone);
      return `<article class="cash-request" aria-label="${esc(member.name)}"><div class="cash-request-head">
        ${Gym.avatar(member)}<div><strong>${esc(member.name)}</strong><p>${esc(row.planName)} · ${money(row.amountPaise)}</p>
        <p><time datetime="${esc(row.createdAt)}">Requested ${requested === dateKey(data.today) ? "today" : requested}</time></p></div>
        ${status("pending")}</div><div class="cash-request-actions">
        ${action("reject-cash", "Reject", row._id)}${action("approve-cash", "Approve payment", row._id, true)}</div></article>`;
    }).join("") + "</div>" + pagination(data, "page");
  }

  function rowsFor(data) {
    if (view === "members") return table(["Member", "Email", "Plan", "Membership status", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.name) + "</strong>", esc(row.email), esc(row.membership?.planName || "—"),
      status(row.membershipStatus),
      '<div class="table-actions">' + action("member", "View", row._id) + action("edit", "Edit", row._id) + "</div>",
    ]), "No members match these filters");
    if (view === "plans") return table(["Plan", "Price", "Duration", "Status", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.name) + "</strong>", money(row.pricePaise), row.durationDays + " days", status(row.active ? "active" : "inactive", row.active ? "Active" : "Inactive"),
      '<div class="table-actions">' + action("edit", "Edit", row._id) + action("associated", "Members", row._id) + "</div>",
    ]), "No membership plans yet");
    return table(["Member", "Visit date", "Check-in", "Recorded by", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.userId?.name || "Member") + "</strong>", dateKey(row.attendanceDate),
      '<span class="semantic-text" data-tone="info">' + time(row.checkedInAt, timezone) + "</span>",
      row.source === "admin" ? "Owner" : "Member",
      '<div class="table-actions">' + action("edit", "Correct", row._id) + action("remove", "Remove", row._id) + "</div>",
    ]), "No check-ins match these filters");
  }

  async function loadList(page = state.page, refresh = false) {
    if (viewSignal.aborted) return;
    const host = $("#admin-list");
    state.page = page;
    const query = new URLSearchParams({ page });
    if (state.q) query.set("q", state.q);
    const cash = view === "members" && state.memberTab === "pending-cash";
    if (view === "members" && ["active", "expired"].includes(state.memberTab)) query.set("membership", state.memberTab);
    if (state.date) query.set("date", state.date);
    const key = (cash ? cashEndpoint : base + view) + "?" + query;
    if (!refresh && listRequest?.key === key) return;
    listRequest?.controller.abort();
    const controller = new AbortController();
    listRequest = { key, controller };
    const signal = AbortSignal.any([viewSignal, controller.signal]);
    host.setAttribute("aria-busy", "true");
    try {
      const data = await api(key, { signal });
      if (signal.aborted) return;
      if (data.page > 1 && data.items.length === 0) return loadList(data.page - 1);
      items = data.items;
      if (data.timezone) timezone = data.timezone;
      if (view === "attendance" && data.today && !state.date) {
        state.date = data.today;
        $("#filters [name=date]").value = data.today;
      }
      if (view === "attendance" && data.today) $("#attendance-filter").textContent = (state.date === "all" ? "All dates" : dateKey(state.date)) + " · " + timezone;
      if (view === "members") $("#cash-count").textContent = "(" + data.pendingCashCount + ")";
      host.innerHTML = cash ? cashCards(data) : rowsFor(data) + pagination(data, "page");
    } catch (error) {
      if (!signal.aborted) host.innerHTML = empty("Unable to load records", error.message) + action("retry", "Retry");
    } finally {
      if (listRequest?.controller === controller) {
        listRequest = undefined;
        host.removeAttribute("aria-busy");
      }
    }
  }

  function localInput(dateValue = new Date()) {
    const parts = Object.fromEntries(new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
    }).formatToParts(dateValue).map(({ type, value }) => [type, value]));
    return parts.year + "-" + parts.month + "-" + parts.day + "T" + parts.hour + ":" + parts.minute + ":" + parts.second;
  }

  function localToIso(value) {
    const complete = value.length === 16 ? value + ":00" : value;
    const target = Date.parse(complete + "Z");
    let result = target;
    for (let i = 0; i < 3; i++) {
      const local = Date.parse(localInput(new Date(result)) + "Z");
      if (local === target) return new Date(result).toISOString();
      result += target - local;
    }
    throw new Error("This time is unavailable in " + timezone + ". Choose a different check-in time.");
  }

  function formFields(row) {
    if (view === "members") return field("name", "Full name", row?.name, "text", { required: "", maxlength: 80 }) +
      field("email", "Email", row?.email, "email", { required: "", maxlength: 254 }) +
      field("phone", "Indian mobile number", row?.phone, "tel", { required: "", maxlength: 16 }) +
      (row ? "" : field("password", "Initial password", "", "password", { required: "", minlength: 8, maxlength: 72, autocomplete: "new-password" }));
    if (view === "attendance") return `<label class="field"><span>Find a member</span><input type="search" data-member-search maxlength="80" placeholder="Type a name or email" autocomplete="off"></label>
      <label class="field"><span>Member</span><select name="userId" required><option value="">Select a member</option>
      ${row?.userId ? '<option value="' + row.userId._id + '" selected>' + esc(row.userId.name) + "</option>" : ""}</select></label>
      ${field("checkedInAt", "Check-in time (" + timezone + ")", localInput(row ? new Date(row.checkedInAt) : new Date()), "datetime-local", { required: "", step: 1 })}`;
    return field("name", "Plan name", row?.name, "text", { required: "", maxlength: 80 }) +
      field("description", "Description", row?.description, "textarea", { required: "", maxlength: 500 }) +
      field("benefits", "Benefits (one per line)", row?.benefits?.join("\n"), "textarea", { maxlength: 1931 }) +
      '<div class="field-row">' + field("price", "Price (₹)", row ? row.pricePaise / 100 : "", "number",
        { required: "", min: 1, max: 1000000, step: "0.01" }) +
      field("durationDays", "Duration (days)", row?.durationDays, "number", { required: "", min: 1, max: 3650 }) + '</div>' +
      '<label class="check-field"><input type="checkbox" name="active" ' + (row?.active === false ? "" : "checked") + "> Active and visible to members</label>";
  }

  function memberSearch(form, row) {
    const input = $("[data-member-search]", form);
    const select = $("[name=userId]", form);
    let request;
    let timer;
    async function search() {
      request?.abort();
      request = new AbortController();
      const { signal } = request;
      try {
        const data = await api(base + "members?limit=30&q=" + encodeURIComponent(input.value), { signal });
        if (signal.aborted) return;
        const selected = select.selectedOptions[0];
        const people = new Map(data.items.map((item) => [item._id, item.name + " · " + item.email]));
        if (selected?.value && !people.has(selected.value)) people.set(selected.value, selected.textContent);
        select.innerHTML = '<option value="">Select a member</option>' + Array.from(people, ([id, label]) =>
          '<option value="' + id + '">' + esc(label) + "</option>").join("");
        select.value = selected?.value || row?.userId?._id || "";
      } catch (error) { if (!signal.aborted) feedback(form, error.message); }
    }
    input.addEventListener("input", () => { clearTimeout(timer); timer = setTimeout(search, 230); });
    form.closest("dialog").addEventListener("close", () => { clearTimeout(timer); request?.abort(); });
    search();
  }

  function edit(row) {
    const singular = { members: "member", plans: "plan", attendance: "attendance record" }[view];
    const modal = dialog(row ? "Edit " + singular : views[view].action,
      `<form class="stack">${formFields(row)}<div class="form-feedback" data-feedback role="alert" hidden></div>
      <div class="form-actions"><button type="button" class="button secondary" data-close>Cancel</button><button type="submit" class="button primary">Save ${icon("check")}</button></div></form>`);
    const form = $("form", modal);
    if (view === "attendance") memberSearch(form, row);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback(form);
      const values = Object.fromEntries(new FormData(form));
      try {
        if (view === "members" && !row) Gym.validatePassword(values.password);
        if (view === "attendance") values.checkedInAt = localToIso(values.checkedInAt);
        if (view === "plans") {
          values.active = form.elements.active.checked;
          if (row?.active && !values.active && !await confirm("Deactivate " + singular + "?", "Members will no longer see this listing. Purchase and member history stays available.", "Deactivate")) return;
          values.pricePaise = Math.round(Number(values.price) * 100);
          delete values.price;
          values.durationDays = Number(values.durationDays);
          values.benefits = values.benefits.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        }
        await busy(event.submitter, () => api(base + view + (row ? "/" + row._id : ""), { method: row ? "PUT" : "POST", body: values }));
        modal.close();
        toast(row ? "Changes saved" : singular[0].toUpperCase() + singular.slice(1) + " added");
        await loadList(state.page, true);
      } catch (error) { feedback(form, error.message); }
    });
  }

  function memberDetail(row) {
    const modal = dialog(row.name, `<div class="stack">
      <div class="stack" data-member-summary><div class="skeleton"></div></div>
      <details class="panel"><summary>Membership history</summary><div data-membership-history class="mt-3"></div></details>
      <div class="stack" data-member-activity></div>
      </div>`, "drawer");
    const summary = $("[data-member-summary]", modal);
    const history = $("[data-membership-history]", modal);
    const activity = $("[data-member-activity]", modal);
    const endpoint = base + "members/" + row._id;
    const pages = { attendancePage: 1, paymentPage: 1, trainingPage: 1 };
    let member;
    let loadingHistory = false;

    async function loadHistory(page = 1) {
      if (loadingHistory) return;
      loadingHistory = true;
      history.setAttribute("aria-busy", "true");
      try {
        const data = await api(endpoint + "/memberships?page=" + page);
        history.innerHTML = Gym.membershipTable(data.items, timezone) + pagination(data, "membership-page");
      } catch (error) {
        history.innerHTML = empty("Unable to load membership history", error.message) + action("membership-page", "Retry", page);
      } finally {
        loadingHistory = false;
        history.removeAttribute("aria-busy");
      }
    }
    history.parentElement.addEventListener("toggle", () => {
      if (history.parentElement.open && !history.innerHTML) loadHistory();
    });

    async function load() {
      summary.setAttribute("aria-busy", "true");
      try {
        const data = await api(endpoint + "?" + new URLSearchParams(pages));
        member = data.user;
        const m = data.membership;
        const account = `<dl class="detail-grid"><div><dt>Email</dt><dd>${esc(member.email)}</dd></div>
          <div><dt>Phone</dt><dd>${esc(member.phone)}</dd></div><div><dt>Account</dt><dd>${status(member.active ? "active" : "inactive")}</dd></div></dl>`;
        const membership = m ? `<strong>${esc(m.planName)}</strong> ${status(data.membershipStatus)}
          <dl class="detail-grid"><div><dt>Starts</dt><dd>${date(m.startsAt, timezone)}</dd></div><div><dt>Expires</dt><dd>${date(m.expiresAt, timezone)}</dd></div>
          <div><dt>Amount</dt><dd>${money(m.pricePaise)}</dd></div></dl>` : empty("No membership purchased");
        const contact = [member.emergencyName, member.emergencyRelationship, member.emergencyPhone].filter(Boolean).join(" · ");
        const accountAction = member.active ? action("deactivate", "Deactivate account") : action("reactivate", "Reactivate account");
        summary.innerHTML = panel("Profile", Gym.avatar(member) + account +
          '<p class="muted">Emergency contact · ' + esc(contact || "Not provided") + '</p><div class="form-actions mt-3">' +
          accountAction + '</div>') + panel("Membership", membership);
        const training = table(["Trainer", "Charge", "Status"], data.trainingHistory.items.map((t) => [esc(t.trainerName), money(t.pricePaise), status(t.status)]), "No personal training activity");
        activity.innerHTML = panel("Attendance history", attendanceTable(data.attendance.items, timezone) + pagination(data.attendance, "attendancePage")) +
          panel("Payment history", paymentTable(data.paymentHistory.items, false, timezone, false) + pagination(data.paymentHistory, "paymentPage")) +
          panel("Personal training", training + pagination(data.trainingHistory, "trainingPage"));
      } catch (error) { summary.innerHTML = empty("Member details unavailable", error.message) + action("member-retry", "Retry"); }
      finally { summary.removeAttribute("aria-busy"); }
    }

    modal.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      const operation = button.dataset.action;
      if (operation === "membership-page") return loadHistory(Number(button.dataset.number || button.dataset.id));
      if (summary.getAttribute("aria-busy") === "true") return;
      if (operation === "member-retry") return load();
      if (Object.hasOwn(pages, operation)) {
        pages[operation] = Number(button.dataset.number);
        return load();
      }
      if (operation !== "deactivate" && operation !== "reactivate") return;
      const deactivating = operation === "deactivate";
      if (deactivating && !await confirm("Deactivate " + member.name + "?",
        "The member will lose account access. Attendance and payment history will remain available.", "Deactivate")) return;
      try {
        await busy(button, () => deactivating ? api(endpoint, { method: "DELETE" }) :
          api(endpoint, { method: "PUT", body: { name: member.name, email: member.email, phone: member.phone, active: true } }));
        toast(deactivating ? "Member deactivated" : "Member reactivated");
        await Promise.all([load(), view === "members" ? loadList(state.page, true) : loadDashboard(true)]);
      } catch (error) { toast(error.message, "error"); }
    });
    load();
  }

  function associated(row) {
    const modal = dialog(row.name + " · Members", '<div data-associated><div class="skeleton"></div></div>', "wide");
    const host = $("[data-associated]", modal);
    async function load(page) {
      host.setAttribute("aria-busy", "true");
      try {
        const data = await api(base + view + "/" + row._id + "/members?page=" + page);
        host.innerHTML = table(["Member", "Email", "Status", "Expires"], data.items.map((item) => [
          esc(item.userId?.name || "Member"), esc(item.userId?.email || ""), status(item.status),
          date(item.expiresAt, timezone),
        ]), "No associated members yet") + pagination(data, "association-page");
      } catch (error) { host.innerHTML = empty("Unable to load associated members", error.message); }
      finally { host.removeAttribute("aria-busy"); }
    }
    modal.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action=association-page]");
      if (button && host.getAttribute("aria-busy") !== "true") load(Number(button.dataset.number));
    });
    load(1);
  }

  async function qrDialog() {
    const data = await api(base + "attendance/qr");
    if (!/^data:image\/png;base64,[a-z0-9+/=]+$/i.test(data.qr)) throw new Error("QR code image is unavailable");
    const modal = dialog("Permanent attendance QR", `<div class="qr-plate"><img src="${data.qr}" alt="Scan to open GymPulse attendance"><strong>GymPulse attendance</strong></div>
      <p class="qr-url muted">${esc(data.url)}</p>
      <div class="qr-actions"><a class="button primary" download="gympulse-attendance.png" href="${data.qr}">Download QR</a>
      <button type="button" class="button secondary" data-print>Print QR</button></div>`);
    $("[data-print]", modal).addEventListener("click", () => window.print());
  }

  async function reviewCash(button, row, approve) {
    const accepted = approve
      ? await confirm("Approve cash payment?", "Confirm that you received the full " + money(row.amountPaise) + " in cash for " + row.planName + ".", "Confirm full payment received")
      : await confirm("Reject cash request?", "The member will be notified of your decision.", "Reject request");
    if (!accepted) return;
    try {
      await busy(button, () => api(cashEndpoint + "/" + row._id + "/" + (approve ? "approve" : "reject"), {
        method: "POST", body: approve ? { receivedInFull: true } : {},
      }));
      toast(approve ? "Cash payment confirmed" : "Cash request rejected");
    } finally {
      await loadList(state.page, true);
    }
  }

  async function listAction(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const operation = button.dataset.action;
    const row = items.find((item) => item._id === button.dataset.id);
    try {
      if (operation === "member-tab" && state.memberTab !== button.dataset.tab) {
        state.memberTab = button.dataset.tab;
        items = [];
        for (const tab of Gym.all("[data-tab]", main)) tab.setAttribute("aria-pressed", String(tab === button));
        $("#admin-list").innerHTML = '<div class="skeleton"></div>';
        return await loadList(1);
      }
      if (row && (operation === "approve-cash" || operation === "reject-cash")) return await reviewCash(button, row, operation === "approve-cash");
      if (operation === "add" || (operation === "edit" && row)) edit(row);
      if (operation === "member" && row) memberDetail(row);
      if (operation === "associated" && row) associated(row);
      if (operation === "qr") await busy(button, qrDialog);
      if (operation === "page") await loadList(Number(button.dataset.number));
      if (operation === "retry") await loadList();
      if (operation === "today" || operation === "all-dates") {
        state.date = operation === "today" ? "" : "all";
        $("#filters [name=date]").value = "";
        await loadList(1);
      }
      if (operation === "remove" && row && await confirm("Remove this check-in?", "This deletes the attendance entry for " + dateKey(row.attendanceDate) + ".", "Remove check-in")) {
        await busy(button, () => api(base + "attendance/" + row._id, { method: "DELETE" }));
        toast("Attendance removed");
        await loadList(state.page, true);
      }
    } catch (error) { toast(error.message, "error"); }
  }

  async function loadDashboard(live = false) {
    const dashboard = await api(base + "dashboard");
    timezone = dashboard.timezone;
    drawDashboard(dashboard, live);
  }
  if (view === "dashboard") {
    await loadDashboard();
    onLive(["finance", "membership", "attendance"], () => loadDashboard(true));
    return;
  }
  ({ timezone } = await api(base + "settings"));
  const config = views[view];
  const actions = (config.action ? action("add", config.action, "", true, "plus") : "") +
    (view === "attendance" ? action("qr", "Attendance QR", "", false, "qr-code") : "");
  const list = '<div id="admin-list" aria-live="polite"><div class="skeleton"></div></div>';
  main.innerHTML = view === "members"
    ? `<section class="panel owner-members"><header class="owner-section-head"><h1>Members</h1>${actions}</header>${filters()}${list}</section>`
    : pageHead(config.title, config.copy, '<div class="flex flex-wrap gap-2">' + actions + "</div>") +
      '<section class="panel">' + filters() + (view === "attendance" ? '<p id="attendance-filter" class="muted mb-2"></p>' : "") + list + '</section>';
  const form = $("#filters");
  if (form?.elements.q) form.elements.q.value = state.q || "";
  if (form?.elements.date) form.elements.date.value = state.date === "all" ? "" : state.date || "";
  let searchTimer;
  const submitFilters = () => {
    clearTimeout(searchTimer);
    const query = Object.fromEntries(new FormData(form));
    state.q = query.q.trim();
    if (view === "attendance") state.date = query.date || "all";
    loadList(1);
  };
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    submitFilters();
  });
  if (view === "members") {
    form.addEventListener("input", () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(submitFilters, 220);
    });
    viewSignal.addEventListener("abort", () => clearTimeout(searchTimer), { once: true });
  }
  main.addEventListener("click", listAction);
  if (view === "members") onLive(["finance", "membership"], () => loadList(state.page, true));
  if (view === "attendance") onLive(["attendance"], () => loadList(state.page, true));
  await loadList();
};

Gym.ownerTrainers = async function ({ $, api, content, state, signal, dialog, confirm, toast, onLive, errorPanel }) {
  const { esc, icon, money, date, status, empty, field, feedback, busy, table, pagination, trainingDays, trainingTime } = Gym;
  const base = "/admin/trainers";
  const tabs = [["all", "All trainers"], ["pending", "Pending requests"], ["cash", "Pending cash payments"], ["active", "Active assignments"]];
  const weekdays = [[1, "Mon"], [2, "Tue"], [3, "Wed"], [4, "Thu"], [5, "Fri"], [6, "Sat"], [0, "Sun"]];
  let tab = state.trainerTab || "all";
  let page = state.trainerPage || 1;
  let rows = [];
  let request;
  let previous;
  let refreshSlots;
  content.innerHTML = `<section class="panel trainer-workspace">
    <header class="owner-section-head"><h1>Trainer management</h1><button type="button" class="button primary" data-trainer-action="add">${icon("plus")} Add trainer</button></header>
    <div class="member-tabs" role="group" aria-label="Filter trainers">${tabs.map(([key, label]) =>
      `<button type="button" class="member-tab" data-trainer-tab="${key}" aria-pressed="${tab === key}">${label}${["pending", "cash"].includes(key) ? ' <span data-count-tab="' + key + '"></span>' : ""}</button>`).join("")}</div>
    <div class="trainer-list" data-rows aria-live="polite"><div class="skeleton"></div></div></section>`;
  const list = $("[data-rows]");
  const button = (key, label, id, primary = false) =>
    '<button class="button ' + (primary ? "primary" : "secondary") + '" type="button" data-trainer-action="' + key +
    '" data-id="' + esc(id) + '">' + esc(label) + '</button>';

  function trainerCard(row) {
    const configured = row.slots.filter((slot) => slot.active || ["booked", "reserved"].includes(slot.status)).length;
    const booked = row.slots.filter((slot) => ["booked", "reserved"].includes(slot.status)).length;
    const used = configured ? 100 * Math.max(0, booked) / configured : 0;
    return `<article class="trainer-card" data-tone="training"><div class="trainer-owner-top"><div><h2>${esc(row.name)}</h2><p class="muted">${esc(row.specialization)}</p>
      ${row.active ? "" : status("inactive")}</div><strong class="semantic-text">${money(row.pricePaise)} <small class="muted">/mo</small></strong></div>
      <div class="trainer-owner-top"><span class="muted">${row.assignedMembers} assigned ${row.assignedMembers === 1 ? "member" : "members"}</span>
      <span class="accent">${row.availableSlots} free ${row.availableSlots === 1 ? "slot" : "slots"}</span></div>
      <div class="progress" role="progressbar" aria-label="Occupied slots" aria-valuenow="${used}"><span style="--progress:${used}%"></span></div>
      <div class="trainer-actions">${button("slots", "Manage slots", row._id)}${button("members", "Members", row._id)}${button("edit", "Edit", row._id)}</div></article>`;
  }

  function queueCard(row) {
    const assigned = tab === "active";
    const cash = tab === "cash";
    const name = row.userId?.name || "Member";
    return `<article class="trainer-card trainer-review" data-tone="training"><div class="trainer-owner-top"><div><h2>${esc(name)}</h2>
      <p class="semantic-text">${assigned ? "Trainer" : "Requested"} ${esc(row.trainerName)}</p></div>${status(row.status === "approved" ? "awaiting-payment" : row.status)}</div>
      <dl class="training-facts"><div><dt>Training slot</dt><dd>${trainingTime(row.slotStart, true)}</dd></div><div><dt>Monthly fee</dt><dd>${money(row.pricePaise)}</dd></div>
      <div><dt>Schedule</dt><dd>${trainingDays(row.workingDays)}</dd></div>
      <div><dt>${assigned ? "Expires" : "Gym membership"}</dt><dd>${assigned ? date(row.expiresAt, state.timezone) : status(row.gymActive ? "active" : "inactive", row.gymActive ? "Active" : "Inactive")}</dd></div>
      ${cash ? '<div><dt>Reserved until</dt><dd>' + date(row.reservedUntil, state.timezone) + ' · ' + Gym.time(row.reservedUntil, state.timezone) + '</dd></div>' : ""}</dl>
      ${assigned ? "" : '<div class="cash-request-actions">' + button(cash ? "decline-cash" : "reject", "Reject", row._id) +
        button(cash ? "approve-cash" : "approve", cash ? "Approve payment" : "Approve request", row._id, true) + '</div>'}</article>`;
  }

  async function load(next = page, reset = false) {
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const current = AbortSignal.any([signal, controller.signal]);
    page = next;
    Object.assign(state, { trainerTab: tab, trainerPage: page });
    if (reset) list.innerHTML = '<div class="skeleton"></div>';
    try {
      const data = await api(base + (tab === "all" ? "?page=" : "/queue?status=" + tab + "&page=") + page, { signal: current });
      if (current.aborted) return;
      if (page > 1 && !data.items.length) return load(page - 1);
      const hash = tab + JSON.stringify(data);
      if (!reset && previous === hash) return;
      previous = hash;
      rows = data.items;
      state.timezone = data.timezone;
      $("[data-count-tab=pending]").textContent = "(" + data.pendingRequests + ")";
      $("[data-count-tab=cash]").textContent = "(" + data.pendingCash + ")";
      const emptyLabel = { all: "No trainers yet.", pending: "No pending training requests.", cash: "No pending cash payments.", active: "No active assignments." };
      list.innerHTML = (rows.map(tab === "all" ? trainerCard : queueCard).join("") ||
        '<p class="member-tab-empty">' + emptyLabel[tab] + '</p>') + pagination(data, "trainer-page");
    } catch (error) {
      if (!current.aborted) errorPanel(list, error, () => load(page, true));
    }
  }

  function edit(row) {
    const modal = dialog(row ? "Edit trainer" : "Add trainer", `<form class="stack">
      ${field("name", "Trainer name", row?.name, "text", { required: "", maxlength: 80 })}
      ${field("specialization", "Specialization", row?.specialization, "text", { required: "", maxlength: 120 })}
      <div class="field-row">
      ${field("experienceYears", "Years of experience", row?.experienceYears, "number", { min: 0, max: 80 })}
      ${field("price", "Monthly price (₹)", row ? row.pricePaise / 100 : "", "number", { min: 1, max: 1000000, step: ".01", required: "" })}</div>
      ${field("imageUrl", "Profile photo URL", row?.imageUrl, "url", { maxlength: 1024 })}
      ${field("certifications", "Certifications (one per line)", row?.certifications?.join("\n"), "textarea", { maxlength: 1451 })}
      ${field("bio", "Biography", row?.bio, "textarea", { maxlength: 650, required: "" })}
      <label class="check-field"><input name="active" type="checkbox" ${row?.active === false ? "" : "checked"}> Listed and accepting requests</label>
      <div data-feedback class="form-feedback" role="alert" hidden></div><button class="button primary">Save trainer</button></form>`, "wide");
    const form = $("form", modal);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback(form);
      const { price, experienceYears, certifications, ...values } = Object.fromEntries(new FormData(form));
      const body = { ...values, active: form.elements.active.checked, pricePaise: Math.round(Number(price) * 100),
        ...(experienceYears !== "" && { experienceYears: Number(experienceYears) }),
        certifications: certifications.split(/\r?\n/).map((line) => line.trim()).filter(Boolean) };
      try {
        await busy(event.submitter, () => api(base + (row ? "/" + row._id : ""), { method: row ? "PUT" : "POST", body }));
        modal.close();
        toast("Trainer saved");
        await load(page, true);
      } catch (error) { feedback(form, error.message); }
    });
  }

  function manageSlots(row) {
    const modal = dialog("Manage slots", `<form class="slot-manager">
      <p class="muted slot-manager-intro">${esc(row.name)} · Training availability</p>
      <div data-schedule><div class="skeleton"></div></div>
      <div data-feedback class="form-feedback" role="alert" hidden></div>
      <button class="button primary slot-save" disabled>Save schedule</button></form>`, "wide");
    const form = $("form", modal);
    const host = $("[data-schedule]", form);
    const save = $(".slot-save", form);
    const endpoint = base + "/" + row._id + "/schedule";
    const groups = [["Morning", 0, 12], ["Afternoon", 12, 17], ["Evening", 17, 24]];
    let schedule;
    let workingDays;
    let selected;
    let saving = false;
    let request;

    const protectedSlot = (slot) => ["booked", "reserved"].includes(slot.status);
    const fits = (slot) => workingDays.size > 0 && [...workingDays].every((day) => slot.days.includes(day));
    const selectedSlot = (slot) => protectedSlot(slot) || (selected.has(slot.start) && fits(slot));
    const minutes = (time) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3));
    const overlaps = (slot, other) => slot.start !== other.start && Math.abs(minutes(slot.start) - minutes(other.start)) < 60;

    function render(focus) {
      const protectedSlots = schedule.slots.filter(protectedSlot);
      const selectedSlots = schedule.slots.filter(selectedSlot);
      const enabledCount = selectedSlots.filter((slot) => !protectedSlot(slot) || slot.active).length;
      const overlapsSelected = (slot) => selectedSlots.some((other) => overlaps(slot, other));
      const dayCount = workingDays.size;
      const upcoming = schedule.effectiveFrom && schedule.effectiveFrom > schedule.today;
      const makeSlot = (slot) => {
        const occupied = protectedSlot(slot);
        const enabled = selectedSlot(slot) && !occupied;
        const unavailable = !fits(slot) || (!enabled && overlapsSelected(slot));
        const label = occupied ? (slot.status === "booked" ? "Booked" : "Reserved") : enabled ? "Available" :
          !dayCount ? "Select working days" : !fits(slot) ? "Outside opening hours" : unavailable ? "Overlaps another slot" : "Unavailable";
        return `<button type="button" class="slot-choice ${occupied ? "slot-" + slot.status : ""}" data-time="${slot.start}" data-tone="${Gym.statusTone(occupied ? slot.status : enabled ? "available" : "unavailable")}"
          aria-pressed="${enabled || (occupied && slot.active)}" ${occupied || unavailable ? "disabled" : ""}>
          <span>${trainingTime(slot.start, true)}</span><small>${label}</small></button>`;
      };
      const options = groups.map(([title, from, to]) => {
        const slots = schedule.slots.filter((slot) => !protectedSlot(slot) &&
          Number(slot.start.slice(0, 2)) >= from && Number(slot.start.slice(0, 2)) < to);
        return slots.length ? `<section class="slot-group"><h4>${title}</h4><div class="slot-grid">${slots.map(makeSlot).join("")}</div></section>` : "";
      }).join("");
      const protectedGroups = ["booked", "reserved"].map((kind) => {
        const rows = protectedSlots.filter((slot) => slot.status === kind);
        return rows.length ? `<section class="slot-group"><h4>${kind === "booked" ? "Booked slots" : "Reserved slots"}</h4>
          <div class="slot-grid">${rows.map(makeSlot).join("")}</div></section>` : "";
      }).join("");
      host.innerHTML = `<section class="slot-working-days"><h3>Working days</h3>
        <div class="slot-days" role="group" aria-label="Working days">${weekdays.map(([day, label]) =>
          `<button type="button" data-day="${day}" aria-pressed="${workingDays.has(day)}"
            ${protectedSlots.length || !schedule.openingDays.includes(day) ? "disabled" : ""}>${label}</button>`).join("")}</div>
        ${protectedSlots.length ? '<p class="muted">Working days are locked while a slot is booked or reserved.</p>' : ""}
        ${upcoming ? '<p class="muted">Using gym hours from ' + Gym.dateKey(schedule.effectiveFrom) + '.</p>' : ""}</section>
        <section class="slot-options"><div class="slot-head"><h3>Available time slots</h3><span class="accent">${enabledCount} selected</span></div>
        <p class="muted">${schedule.openingDays.length ? "Select hours that fit every selected day · " + esc(schedule.timezone) :
          'Set opening hours in <a class="text-link" href="/admin.html?view=operations">Gym operations</a> to enable training slots.'}</p>
        <div class="slot-bulk"><button type="button" data-bulk="select" ${schedule.slots.some((slot) => !protectedSlot(slot) && fits(slot) && !selectedSlot(slot) && !overlapsSelected(slot)) ? "" : "disabled"}>Select all</button>
          <button type="button" data-bulk="clear" ${selected.size ? "" : "disabled"}>Clear all</button></div>
        ${options}${protectedGroups}</section>
        <dl class="slot-totals"><div><dt>Working days</dt><dd>${dayCount} ${dayCount === 1 ? "day" : "days"}/week</dd></div>
          <div><dt>Enabled training slots</dt><dd>${enabledCount} ${enabledCount === 1 ? "hour" : "hours"}/day</dd></div></dl>`;
      save.disabled = saving;
      if (focus) $(focus, host)?.focus({ preventScroll: true });
    }

    async function loadSchedule() {
      if (saving || signal.aborted || !modal.open) return;
      request?.abort();
      request = new AbortController();
      const current = AbortSignal.any([signal, request.signal]);
      try {
        const data = await api(endpoint, { signal: current });
        if (current.aborted) return;
        schedule = data;
        const occupied = schedule.slots.filter(protectedSlot);
        if (!workingDays || occupied.length) workingDays = new Set(schedule.workingDays);
        if (!selected) selected = new Set(schedule.slots.filter((slot) => slot.active && !protectedSlot(slot)).map((slot) => slot.start));
        if (!occupied.length) workingDays = new Set([...workingDays].filter((day) => schedule.openingDays.includes(day)));
        selected = new Set(schedule.slots.filter((slot) => selected.has(slot.start) && !protectedSlot(slot) &&
          fits(slot) && !occupied.some((other) => overlaps(slot, other))).map((slot) => slot.start));
        render();
      } catch (error) {
        if (!current.aborted) {
          save.disabled = true;
          errorPanel(host, error, loadSchedule);
        }
      }
    }

    form.addEventListener("click", (event) => {
      const control = event.target.closest("[data-day],[data-time],[data-bulk]");
      if (!control || saving) return;
      const { day, time, bulk } = control.dataset;
      if (day !== undefined) {
        const value = Number(day);
        if (workingDays.has(value)) workingDays.delete(value);
        else workingDays.add(value);
        // Discard choices that no longer fit the new combination of days.
        selected = new Set(schedule.slots.filter((slot) => selected.has(slot.start) && fits(slot)).map((slot) => slot.start));
        render('[data-day="' + day + '"]');
      } else if (time) {
        if (selected.has(time)) selected.delete(time);
        else selected.add(time);
        render('[data-time="' + time + '"]');
      } else {
        if (bulk === "clear") selected.clear();
        else for (const slot of schedule.slots) {
          if (!protectedSlot(slot) && fits(slot) && !schedule.slots.some((other) => selectedSlot(other) && overlaps(slot, other))) {
            selected.add(slot.start);
          }
        }
        render('[data-bulk="' + bulk + '"]');
      }
    });

    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      if (!schedule || saving) return;
      feedback(form);
      saving = true;
      request?.abort();
      const body = {
        workingDays: [...workingDays],
        slots: schedule.slots.filter(selectedSlot).map((slot) => ({
          ...(slot._id && { _id: slot._id }), start: slot.start, active: protectedSlot(slot) ? slot.active : true,
        })),
      };
      try {
        await busy(save, () => api(endpoint, { method: "PUT", body }));
        modal.close();
        toast("Schedule saved");
        await load(page, true);
      } catch (error) {
        feedback(form, error.message);
        saving = false;
        await loadSchedule();
      }
    });
    refreshSlots = loadSchedule;
    modal.addEventListener("close", () => {
      request?.abort();
      refreshSlots = undefined;
    }, { once: true });
    loadSchedule();
  }

  async function members(row) {
    const modal = dialog(row.name + " · Members", '<div data-members><div class="skeleton"></div></div>', "wide");
    const host = $("[data-members]", modal);
    async function listMembers(next) {
      try {
        const result = await api(base + "/" + row._id + "/members?page=" + next);
        host.innerHTML = table(["Member", "Slot", "Status", "Expires"], result.items.map((item) => [
          esc(item.userId?.name || "Member"), trainingTime(item.slotStart, true), status(item.status), date(item.expiresAt, result.timezone),
        ]), "No assigned members") + pagination(result, "assigned-page");
      } catch (error) { if (!signal.aborted) errorPanel(host, error, () => listMembers(next)); }
    }
    modal.addEventListener("click", (event) => {
      const control = event.target.closest("[data-action=assigned-page]");
      if (control) listMembers(Number(control.dataset.number));
    });
    await listMembers(1);
  }

  async function review(row, operation, control) {
    const cash = operation.endsWith("cash");
    const approve = operation.startsWith("approve");
    if (cash && approve && !await confirm("Confirm cash payment?",
      "Confirm you received the full " + money(row.pricePaise) + " for " + row.trainerName + ".", "Confirm payment")) return;
    if (!approve && !await confirm("Reject " + (cash ? "cash payment?" : "training request?"), "The member will see the updated status.", "Reject")) return;
    const path = cash ? "/payments/" + row.openPaymentId : "/requests/" + row._id;
    try {
      await busy(control, () => api(base + path + (approve ? "/approve" : "/reject"), {
        method: "POST", body: cash && approve ? { receivedInFull: true } : {},
      }));
      toast(cash ? (approve ? "Training payment confirmed" : "Cash payment rejected") : (approve ? "Training request approved" : "Training request rejected"));
    } finally { await load(page, true); }
  }

  content.addEventListener("click", async (event) => {
    const control = event.target.closest("button");
    if (!control) return;
    const { trainerTab, trainerAction, action, id, number } = control.dataset;
    try {
      if (trainerTab && trainerTab !== tab) {
        tab = trainerTab;
        for (const item of Gym.all("[data-trainer-tab]", content)) item.setAttribute("aria-pressed", String(item === control));
        await load(1, true);
      }
      if (action === "trainer-page") await load(Number(number), true);
      if (trainerAction === "add") return edit();
      const row = rows.find((item) => item._id === id);
      if (!row) return;
      if (trainerAction === "edit") edit(row);
      if (trainerAction === "slots") manageSlots(row);
      if (trainerAction === "members") await members(row);
      if (["approve", "reject", "approve-cash", "decline-cash"].includes(trainerAction)) await review(row, trainerAction, control);
    } catch (error) { toast(error.message, "error"); }
  });
  onLive(["training", "membership", "finance", "gym"], () => Promise.all([load(), refreshSlots?.()]));
  const timer = setInterval(() => load(), 60000);
  signal.addEventListener("abort", () => clearInterval(timer), { once: true });
  await load();
};
