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
  const base = "/admin/";
  state.page ??= 1;
  let timezone = "Asia/Kolkata";
  let listRequest;
  let items = [];
  const views = {
    members: { title: "Members", copy: "Find members and manage their accounts.", action: "Add member", filter: ["active", "inactive"] },
    plans: { title: "Membership plans", copy: "Manage the plans members can purchase.", action: "Create plan" },
    trainers: { title: "Trainers", copy: "Manage trainer profiles and review coaching interest.", action: "Add trainer" },
    attendance: { title: "Attendance", copy: "Review check-ins and manage the gym’s permanent QR code.", action: "Mark attendance" },
  };

  function action(name, label, id = "", primary = false, glyph = "") {
    return `<button type="button" class="button ${primary ? "primary" : "secondary"}" data-action="${name}" data-id="${id}">${glyph ? icon(glyph) : ""}${esc(label)}</button>`;
  }
  function activity(rows, render, label) {
    return rows.length ? '<ul class="activity-list">' + rows.map(render).join("") + "</ul>" : empty(label);
  }
  function panel(title, content, extra = "") {
    return `<section class="panel"><div class="panel-head"><h2>${esc(title)}</h2>${extra}</div>${content}</section>`;
  }
  const overviewCharts = [];
  function clearCharts() { overviewCharts.splice(0).forEach((chart) => chart.destroy()); }
  viewSignal.addEventListener("abort", clearCharts, { once: true });
  function drawDashboard(data, live = false) {
    clearCharts();
    const metrics = [
      ["Registered members", data.totalMembers, "users"], ["Active members", data.activeMembers, "badge-check"],
      ["Expired memberships", data.expiredMembers, "clock"], ["Today’s check-ins", data.attendanceToday, "scan-line"],
      ["Successful revenue", data.revenuePaise, "wallet", true],
    ];
    const cards = metrics.map(([label, n, symbol, currency]) => `<article class="panel metric">${icon(symbol)}<span>${label}</span>
      <strong data-count="${n}" ${currency ? 'data-money="true"' : ""}>${currency ? money(n) : n.toLocaleString("en-IN")}</strong></article>`).join("");
    const chartRows = [
      { title: "Revenue trend", id: "revenue", items: data.revenueTrend, labels: data.revenueTrend.map((row) => new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" }).format(new Date(row.label + "-01T00:00:00Z"))), asValue: (value) => money(value), type: "line" },
      { title: "Attendance trend", id: "trend", items: data.attendanceTrend, labels: data.attendanceTrend.map((row) => dateKey(row.label).split(" ").slice(0, 2).join(" ")), asValue: (value) => value, type: "bar" },
      { title: "Membership distribution", id: "distribution", items: data.distribution.map((row) => ({ value: row.count })), labels: data.distribution.map((row) => row.label), asValue: (value) => value, type: "doughnut" },
    ];

    function chartPanel(chart) {
      if (!chart.items.some((item) => item.value)) return panel(chart.title, empty("No activity yet", "This chart will show data as it is recorded."));
      return panel(chart.title, `<div class="chart-wrap"><canvas id="chart-${chart.id}" role="img" aria-label="${chart.title}"></canvas></div>
        <details class="mt-3 muted"><summary>View chart data</summary>
        ${table(["Period or plan", "Total"], chart.items.map((item, index) => [esc(chart.labels[index]), esc(chart.asValue(item.value))]))}</details>`);
    }
    const memberList = activity(data.recentMembers, (row) => `<li><span class="avatar">${icon("user-round")}</span>
      <div><strong>${esc(row.name)}</strong><small>${esc(row.email)}</small></div><time>${date(row.createdAt, timezone)}</time></li>`, "No registrations yet");
    const checkIns = activity(data.recentCheckIns, (row) => `<li><span class="avatar">${icon("scan-line")}</span>
      <div><strong>${esc(row.userId?.name || "Member")}</strong><small>${dateKey(row.attendanceDate)}</small></div><time>${time(row.checkedInAt, timezone)}</time></li>`, "No check-ins yet");
    main.innerHTML = pageHead("Gym overview", dateKey(data.today) + " · " + timezone) + `<div class="stack"><div class="metrics">${cards}</div>
      <div class="columns">${chartPanel(chartRows[0])}${chartPanel(chartRows[1])}</div>
      <div class="columns">${chartPanel(chartRows[2])}${panel("Recent registrations", memberList)}</div>
      ${panel("Recent check-ins", checkIns)}${panel("Recent payments", paymentTable(data.recentPayments, true, timezone))}</div>`;
    function paintCharts() {
      if (!window.Chart) return;
      const styles = getComputedStyle(document.documentElement);
      const accent = styles.getPropertyValue("--accent").trim();
      const green = styles.getPropertyValue("--accent-bg").trim();
      const grid = styles.getPropertyValue("--line").trim();
      const muted = styles.getPropertyValue("--muted").trim();
      const surface = styles.getPropertyValue("--surface").trim();
      const ink = styles.getPropertyValue("--text").trim();
      const colors = [accent, "#ffa028", "#8a8a8a", "#ff5050", "#0fa858", "#a9aca9"];
      const fillRevenue = ({ chart }) => {
        if (!chart.chartArea) return green;
        const { top, bottom } = chart.chartArea;
        const gradient = chart.ctx.createLinearGradient(0, top, 0, bottom);
        gradient.addColorStop(0, "rgba(31,206,126,.26)");
        gradient.addColorStop(1, "rgba(31,206,126,0)");
        return gradient;
      };
      for (const chart of chartRows) {
        const canvas = $("#chart-" + chart.id);
        if (!canvas) continue;
        const ring = chart.type === "doughnut";
        const revenue = chart.id === "revenue";
        const instance = new Chart(canvas, {
          type: chart.type,
          data: { labels: chart.labels, datasets: [{
            data: chart.items.map((row) => revenue ? row.value / 100 : row.value), borderColor: ring ? surface : accent,
            backgroundColor: ring ? chart.items.map((_, index) => colors[index % colors.length]) : chart.type === "line" ? fillRevenue : accent,
            borderWidth: ring ? 2 : 1.5, borderRadius: 5, tension: .32, fill: chart.type === "line", pointRadius: 2,
          }] },
          options: {
            responsive: true, maintainAspectRatio: false,
            animation: live || Gym.reduced.matches ? false : { duration: 600 },
            scales: ring ? {} : { x: { ticks: { color: muted }, grid: { display: false } },
              y: { beginAtZero: true, ticks: { color: muted, precision: 0 }, grid: { color: grid } } },
            plugins: {
              legend: { display: ring, position: "bottom", labels: { color: muted, boxWidth: 11 } },
              tooltip: { backgroundColor: surface, titleColor: ink, bodyColor: ink, borderColor: grid, borderWidth: 1, padding: 11, callbacks: { label: (point) => revenue ? money(point.raw * 100) : String(point.raw) } },
            },
          },
        });
        overviewCharts.push(instance);
      }
    }
    paintCharts();
    if (!live) animate();
  }

  function filters() {
    const config = views[view];
    const search = ["members", "attendance"].includes(view)
      ? `<label>${icon("search")}<input aria-label="Search ${config.title.toLowerCase()}" name="q" type="search" placeholder="Search name or email" maxlength="80"></label>` : "";
    const statusFilter = config.filter ? '<label><span class="sr-only">Filter by status</span><select name="status"><option value="">All statuses</option>' +
      config.filter.map((value) => '<option value="' + value + '">' + ({ active: "Active accounts", inactive: "Deactivated accounts" })[value] + "</option>").join("") + "</select></label>" : "";
    const dateFilter = view === "attendance" ? '<label><span class="sr-only">Filter by date</span><input type="date" name="date"></label><button type="button" class="button secondary" data-action="today">Today</button><button type="button" class="button secondary" data-action="all-dates">All dates</button>' : "";
    if (!search && !statusFilter && !dateFilter) return "";
    return '<form class="toolbar" id="filters">' + search + statusFilter + dateFilter + '<button type="submit" class="button secondary">Apply filters</button></form>';
  }

  function rowsFor(data) {
    if (view === "members") return table(["Member", "Email", "Account", "Membership", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.name) + "</strong>", esc(row.email), status(row.active ? "active" : "inactive"),
      (row.membership ? esc(row.membership.planName) + " " : "") + status(row.membershipStatus),
      '<div class="table-actions">' + action("member", "View", row._id) + action("membership-history", "Membership history", row._id) + action("edit", "Edit", row._id) +
      (row.active ? action("deactivate", "Deactivate", row._id) : action("reactivate", "Reactivate", row._id)) + "</div>",
    ]), "No members match these filters");
    if (view === "plans") return table(["Plan", "Price", "Duration", "Status", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.name) + "</strong>", money(row.pricePaise), row.durationDays + " days", status(row.active ? "active" : "inactive"),
      '<div class="table-actions">' + action("edit", "Edit", row._id) + action("associated", "Members", row._id) + "</div>",
    ]), "No membership plans yet");
    if (view === "trainers") return table(["Trainer", "Specialization", "Charge", "Status", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.name) + "</strong>", esc(row.specialization), money(row.pricePaise), status(row.active ? "active" : "inactive"),
      '<div class="table-actions">' + action("edit", "Edit", row._id) + action("associated", "Members", row._id) + "</div>",
    ]), "No trainers yet");
    return table(["Member", "Visit date", "Check-in", "Recorded by", "Actions"], data.items.map((row) => [
      "<strong>" + esc(row.userId?.name || "Member") + "</strong>", dateKey(row.attendanceDate), time(row.checkedInAt, timezone),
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
    if (state.status) query.set("status", state.status);
    if (state.date) query.set("date", state.date);
    const key = String(query);
    if (!refresh && listRequest?.key === key) return;
    listRequest?.controller.abort();
    const controller = new AbortController();
    listRequest = { key, controller };
    const signal = AbortSignal.any([viewSignal, controller.signal]);
    host.setAttribute("aria-busy", "true");
    try {
      const data = await api(base + view + "?" + query, { signal });
      if (signal.aborted) return;
      if (data.page > 1 && data.items.length === 0) return loadList(data.page - 1);
      items = data.items;
      if (data.timezone) timezone = data.timezone;
      if (data.today && !state.date) {
        state.date = data.today;
        $("#filters [name=date]").value = data.today;
      }
      if (data.today) $("#attendance-filter").textContent = (state.date === "all" ? "All dates" : dateKey(state.date)) + " · " + timezone;
      host.innerHTML = rowsFor(data) + pagination(data, "page");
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
    const price = field("price", view === "plans" ? "Price (₹)" : "Personal training charge (₹)",
      row ? row.pricePaise / 100 : "", "number", { required: "", min: 1, max: 1000000, step: "0.01" });
    const details = view === "plans" ? field("description", "Description", row?.description, "textarea", { required: "", maxlength: 500 }) +
      field("benefits", "Benefits (one per line)", row?.benefits?.join("\n"), "textarea", { maxlength: 1931 }) +
      '<div class="field-row">' + price + field("durationDays", "Duration (days)", row?.durationDays, "number", { required: "", min: 1, max: 3650 }) + "</div>" :
      field("specialization", "Specialization", row?.specialization, "text", { required: "", maxlength: 120 }) +
      field("bio", "Bio", row?.bio, "textarea", { required: "", maxlength: 650 }) +
      '<div class="field-row">' + price + field("imageUrl", "Profile image URL (optional)", row?.imageUrl, "url", { maxlength: 1024 }) + "</div>";
    return field("name", view === "plans" ? "Plan name" : "Trainer name", row?.name, "text", { required: "", maxlength: 80 }) +
      details + '<label class="check-field"><input type="checkbox" name="active" ' + (row?.active === false ? "" : "checked") + "> Active and visible to members</label>";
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
    const singular = { members: "member", plans: "plan", trainers: "trainer", attendance: "attendance record" }[view];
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
        if (view === "plans" || view === "trainers") {
          values.active = form.elements.active.checked;
          if (row?.active && !values.active && !await confirm("Deactivate " + singular + "?", "Members will no longer see this listing. Purchase and member history stays available.", "Deactivate")) return;
          values.pricePaise = Math.round(Number(values.price) * 100);
          delete values.price;
          if (view === "plans") {
          values.durationDays = Number(values.durationDays);
          values.benefits = values.benefits.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        }
        }
        await busy(event.submitter, () => api(base + view + (row ? "/" + row._id : ""), { method: row ? "PUT" : "POST", body: values }));
        modal.close();
        toast(row ? "Changes saved" : singular[0].toUpperCase() + singular.slice(1) + " added");
        await loadList(state.page, true);
      } catch (error) { feedback(form, error.message); }
    });
  }

  function membershipHistory(row) {
    const modal = dialog("Membership history · " + row.name, '<div data-history><div class="skeleton"></div></div>', "wide");
    const host = $("[data-history]", modal);
    let busy = false;
    async function load(page) {
      if (busy) return;
      busy = true;
      try {
        const data = await api(base + "members/" + row._id + "/memberships?page=" + page);
        host.innerHTML = Gym.membershipTable(data.items, timezone) + pagination(data, "membership-page");
      } catch (error) {
        host.innerHTML = empty("Unable to load membership history", error.message) + action("membership-page", "Retry", page);
      } finally { busy = false; }
    }
    modal.addEventListener("click", (event) => {
      const button = event.target.closest("[data-action=membership-page]");
      if (button) load(Number(button.dataset.number || button.dataset.id));
    });
    load(1);
  }

  function memberDetail(row) {
    const modal = dialog(row.name, '<div class="skeleton"></div>', "drawer");
    const pages = { attendancePage: 1, paymentPage: 1, trainingPage: 1 };
    async function load() {
      let host = $("[data-member-detail]", modal);
      if (!host) {
        $(".skeleton", modal).outerHTML = '<div class="stack" data-member-detail><div class="skeleton"></div></div>';
        host = $("[data-member-detail]", modal);
      }
      host.setAttribute("aria-busy", "true");
      try {
        const data = await api(base + "members/" + row._id + "?" + new URLSearchParams(pages));
        const m = data.membership;
        const account = `<dl class="detail-grid"><div><dt>Email</dt><dd>${esc(data.user.email)}</dd></div>
          <div><dt>Phone</dt><dd>${esc(data.user.phone)}</dd></div><div><dt>Account</dt><dd>${status(data.user.active ? "active" : "inactive")}</dd></div></dl>`;
        const membership = m ? `<strong>${esc(m.planName)}</strong> ${status(data.membershipStatus)}
          <dl class="detail-grid"><div><dt>Starts</dt><dd>${date(m.startsAt, timezone)}</dd></div><div><dt>Expires</dt><dd>${date(m.expiresAt, timezone)}</dd></div>
          <div><dt>Amount</dt><dd>${money(m.pricePaise)}</dd></div></dl>` : empty("No membership purchased");
        const training = table(["Trainer", "Charge", "Status"], data.trainingHistory.items.map((t) => [esc(t.trainerName), money(t.pricePaise), status(t.status)]), "No personal training activity");
        host.innerHTML = panel("Profile", Gym.avatar(data.user) + account +
          '<p class="muted">Emergency contact · ' + esc([data.user.emergencyName, data.user.emergencyRelationship, data.user.emergencyPhone].filter(Boolean).join(" · ") || "Not provided") +
          '</p><a class="button secondary mt-3" href="/api/user/card/' + esc(row._id) + '">Download membership card</a>') + panel("Membership", membership) +
          panel("Attendance history", attendanceTable(data.attendance.items, timezone) + pagination(data.attendance, "attendancePage")) +
          panel("Payment history", paymentTable(data.paymentHistory.items, false, timezone, false) + pagination(data.paymentHistory, "paymentPage")) +
          panel("Personal training", training + pagination(data.trainingHistory, "trainingPage"));
      } catch (error) { host.innerHTML = empty("Member details unavailable", error.message); }
      finally { host.removeAttribute("aria-busy"); }
    }
    modal.addEventListener("click", (event) => {
      const button = event.target.closest("[data-number]");
      if (!button || $("[data-member-detail]", modal)?.getAttribute("aria-busy") === "true") return;
      pages[button.dataset.action] = Number(button.dataset.number);
      load();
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
        host.innerHTML = table(["Member", "Email", "Status", view === "plans" ? "Expires" : "Requested"], data.items.map((item) => [
          esc(item.userId?.name || "Member"), esc(item.userId?.email || ""), status(item.status),
          date(view === "plans" ? item.expiresAt : item.createdAt, timezone),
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

  async function cashRequests() {
    const host = $("#cash-requests");
    const endpoint = base + "members/cash-requests";
    let rows = [];
    let page = 1;
    let request;
    async function load(next = page) {
      request?.abort();
      request = new AbortController();
      const signal = AbortSignal.any([viewSignal, request.signal]);
      try {
        const data = await api(endpoint + "?page=" + next, { signal });
        if (next > 1 && !data.items.length) return load(next - 1);
        page = next;
        rows = data.items;
        $("#cash-count").textContent = data.total + " pending";
        host.innerHTML = table(["Member", "Plan", "Amount", "Requested", "Actions"], rows.map((row) => [
          esc(row.userId?.name || row.memberName), esc(row.planName), money(row.amountPaise),
          date(row.createdAt, timezone) + " · " + time(row.createdAt, timezone),
          '<div class="table-actions">' + action("approve-cash", "Approve", row._id, true) + action("reject-cash", "Reject", row._id) + '</div>',
        ]), "No cash payments awaiting approval") + pagination(data, "cash-page");
      } catch (error) {
        if (!signal.aborted) host.innerHTML = empty("Unable to load cash requests", error.message) + action("cash-retry", "Retry");
      }
    }
    host.addEventListener("click", async (event) => {
      const button = event.target.closest("[data-action]");
      if (!button) return;
      if (button.dataset.action === "cash-page") return load(Number(button.dataset.number));
      if (button.dataset.action === "cash-retry") return load();
      const row = rows.find((item) => item._id === button.dataset.id);
      if (!row) return;
      const approve = button.dataset.action === "approve-cash";
      const accepted = approve
        ? await confirm("Approve cash payment?", "Confirm that you received the full " + money(row.amountPaise) + " in cash for " + row.planName + ".", "Confirm full payment received")
        : await confirm("Reject cash request?", "The member will be notified of your decision.", "Reject request");
      if (!accepted) return;
      try {
        await busy(button, () => api(endpoint + "/" + row._id + "/" + (approve ? "approve" : "reject"), {
          method: "POST", body: approve ? { receivedInFull: true } : {},
        }));
        toast(approve ? "Cash payment confirmed" : "Cash request rejected");
        if (approve) await loadList(state.page, true);
      } catch (error) { toast(error.message, "error"); }
      await load();
    });
    onLive(["finance"], () => load());
    await load();
  }

  async function listAction(event) {
    const button = event.target.closest("[data-action]");
    if (!button) return;
    const operation = button.dataset.action;
    const row = items.find((item) => item._id === button.dataset.id);
    try {
      if (operation === "add" || (operation === "edit" && row)) edit(row);
      if (operation === "member" && row) memberDetail(row);
      if (operation === "membership-history" && row) membershipHistory(row);
      if (operation === "associated" && row) associated(row);
      if (operation === "qr") await busy(button, qrDialog);
      if (operation === "page") await loadList(Number(button.dataset.number));
      if (operation === "retry") await loadList();
      if (operation === "today" || operation === "all-dates") {
        state.date = operation === "today" ? "" : "all";
        $("#filters [name=date]").value = "";
        await loadList(1);
      }
      if (operation === "deactivate" && row && await confirm("Deactivate " + row.name + "?", "The member will lose account access. Attendance and payment history will remain available.", "Deactivate")) {
        await busy(button, () => api(base + "members/" + row._id, { method: "DELETE" }));
        toast("Member deactivated");
        await loadList(state.page, true);
      }
      if (operation === "reactivate" && row) {
        await busy(button, () => api(base + "members/" + row._id, { method: "PUT",
          body: { name: row.name, email: row.email, phone: row.phone, active: true } }));
        toast("Member reactivated");
        await loadList(state.page, true);
      }
      if (operation === "remove" && row && await confirm("Remove this check-in?", "This deletes the attendance entry for " + dateKey(row.attendanceDate) + ".", "Remove check-in")) {
        await busy(button, () => api(base + "attendance/" + row._id, { method: "DELETE" }));
        toast("Attendance removed");
        await loadList(state.page, true);
      }
    } catch (error) { toast(error.message, "error"); }
  }

  if (view === "overview") {
    const dashboard = await api(base + "dashboard");
    timezone = dashboard.timezone;
    drawDashboard(dashboard);
    onLive(["finance", "membership", "attendance"], async () => drawDashboard(await api(base + "dashboard"), true));
    return;
  }
  ({ timezone } = await api(base + "settings"));
  const config = views[view];
  const actions = (config.action ? action("add", config.action, "", true, "plus") : "") +
    (view === "attendance" ? action("qr", "Attendance QR", "", false, "qr-code") : "");
  main.innerHTML = pageHead(config.title, config.copy, '<div class="flex flex-wrap gap-2">' + actions + "</div>") +
    (view === "members" ? '<section class="panel mb-3"><div class="panel-head"><h2>Cash payment requests</h2><span class="status pending" id="cash-count" aria-live="polite"></span></div><div id="cash-requests"><div class="skeleton"></div></div></section>' : "") +
    '<section class="panel">' + filters() + (view === "attendance" ? '<p id="attendance-filter" class="muted mb-2"></p>' : "") +
    '<div id="admin-list" aria-live="polite"><div class="skeleton"></div></div></section>';
  const form = $("#filters");
  if (form?.elements.q) form.elements.q.value = state.q || "";
  if (form?.elements.status) form.elements.status.value = state.status || "";
  if (form?.elements.date) form.elements.date.value = state.date === "all" ? "" : state.date || "";
  form?.addEventListener("submit", (event) => {
    event.preventDefault();
    const query = Object.fromEntries(new FormData(event.currentTarget));
    state.q = query.q || "";
    state.status = query.status || "";
    if (view === "attendance") state.date = query.date || "all";
    loadList(1);
  });
  main.addEventListener("click", listAction);
  if (view === "attendance" || view === "members") onLive(view === "attendance" ? ["attendance"] : ["membership"], () => loadList(state.page, true));
  await Promise.all([loadList(), view === "members" && cashRequests()]);
};
