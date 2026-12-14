Gym.analyticsSection = async function ({ $, api, content, state, signal, toast, onLive }) {
  const { esc, field, money, table, empty, pageHead, busy } = Gym;
  const base = "/api/admin/reports/";
  let charts = [];
  let request;
  let data;
  const destroy = () => { charts.forEach((chart) => chart.destroy()); charts = []; };
  signal.addEventListener("abort", destroy, { once: true });
  const options = (name, title, values) => '<label class="field"><span>' + title + '</span><select name="' + name + '">' +
    values.map(([value, text]) => '<option value="' + value + '">' + text + '</option>').join("") + '</select></label>';
  content.innerHTML = pageHead("Analytics", "Collections, membership and attendance trends") +
    '<section class="panel stack"><form id="analytics-filters" class="toolbar">' +
    field("from", "From", state.from || "", "date") + field("to", "To", state.to || "", "date") +
    options("grouping", "Grouping", [["daily", "Daily"], ["weekly", "Weekly"], ["monthly", "Monthly"], ["yearly", "Yearly"]]) +
    options("method", "Payment method", [["", "All methods"], ["cash", "Cash"], ["cashfree", "Cashfree"]]) +
    '<button class="button primary">Apply filters</button></form><div id="analytics-results"></div></section>' +
    '<section class="panel stack mt-3"><h2>Reports and exports</h2><form id="analytics-export" class="toolbar">' +
    options("type", "Report", ["analytics", "members", "memberships", "payments", "dues", "attendance"].map((key) => [key, key[0].toUpperCase() + key.slice(1)])) +
    field("q", "Member name or email", "", "search") +
    options("status", "Status (where applicable)", [["", "All"], ["active", "Active account"], ["inactive", "Inactive account"], ["current", "Current membership"], ["expired", "Expired membership"], ["paid", "Successful transaction"], ["pending", "Pending transaction"], ["failed", "Failed transaction"]]) +
    '<a data-file="csv" class="button secondary">Download CSV</a><a data-file="xlsx" class="button secondary">Download XLSX</a>' +
    '<button class="button secondary" type="button" data-print-report>Print report</button></form></section>';
  const filters = $("#analytics-filters", content);
  const exports = $("#analytics-export", content);
  for (const key of ["grouping", "method"]) filters.elements[key].value = state[key] || filters.elements[key].value;
  function params() {
    return Object.fromEntries([...new FormData(filters)].filter(([, value]) => value));
  }
  function exportUrl(format) {
    const { type, q, status } = Object.fromEntries(new FormData(exports));
    const selected = { ...(data ? { from: data.from, to: data.to, grouping: data.grouping, method: state.method } : params()), format };
    if (q) selected.q = q;
    if (status && ((type === "payments" && ["paid", "pending", "failed"].includes(status)) ||
        (type === "members" && ["active", "inactive"].includes(status)) ||
        (type === "memberships" && ["current", "expired"].includes(status)))) selected.status = status;
    return base + type + "?" + new URLSearchParams(Object.entries(selected).filter(([, value]) => value));
  }
  const links = () => {
    const type = exports.elements.type.value;
    exports.elements.q.disabled = type === "analytics";
    const allowed = { members: ["active", "inactive"], memberships: ["current", "expired"], payments: ["paid", "pending", "failed"] };
    const options = allowed[type] || [];
    const status = exports.elements.status;
    if (!options.includes(status.value)) status.value = "";
    status.disabled = !options.length;
    for (const option of status.options) option.hidden = option.value !== "" && !options.includes(option.value);
    for (const link of Gym.all("[data-file]", exports)) link.href = exportUrl(link.dataset.file);
  };
  function chart(id, labels, datasets) {
    if (!window.Chart) return;
    const styles = getComputedStyle(document.documentElement);
    const muted = styles.getPropertyValue("--muted").trim();
    const line = styles.getPropertyValue("--line").trim();
    charts.push(new Chart($("#" + id, content), { type: "bar", data: { labels, datasets }, options: {
      responsive: true, maintainAspectRatio: false, animation: !Gym.reduced.matches,
      scales: { x: { ticks: { color: muted }, grid: { display: false } }, y: { ticks: { color: muted }, grid: { color: line } } },
      plugins: { legend: { labels: { color: muted } } },
    } }));
  }
  function draw(result) {
    const { finance, members, attendance } = result;
    const rate = (numerator, denominator) => denominator ? (100 * numerator / denominator).toFixed(1) + "%" : "—";
    const contactTable = (rows) => table(["Member", "Plan", "Expiry", "Last seen"], rows.map((row) =>
      [esc(row.name), esc(row.plan), Gym.date(row.expiry, result.timezone), row.lastVisit ? Gym.dateKey(row.lastVisit) : "—"]), "No matching members");
    $("#analytics-results", content).innerHTML = '<div class="stack"><p class="muted">' + esc(result.from) + ' to ' + esc(result.to) +
      '</p><div class="metrics">' + [
        ["Gross collections", money(finance.gross)], ["Completed refunds", money(finance.refunds)], ["Net collections", money(finance.net)],
        ["Outstanding dues", money(finance.outstanding)], ["Cashfree", money(finance.cashfree)], ["Cash", money(finance.cash)],
        ["Previous period net", money(finance.previous.net)], ["Net change", money(finance.net - finance.previous.net)], ["Registered members", members.registered],
        ["Active memberships", members.active], ["Expired memberships", members.expired], ["Inactive accounts", members.inactiveAccounts],
        ["On-time renewals", rate(members.renewed, members.eligibleExpiries)], ["30-day retention", rate(members.retained, members.mature)],
      ].map(([name, value]) => '<article class="panel metric"><span>' + name + '</span><strong>' + esc(value) + '</strong></article>').join("") +
      '</div><div class="columns">' + [["finance", "Collections and refunds"], ["growth", "New members"], ["visits", "Attendance trend"], ["hours", "Busiest gym hours"]]
        .map(([id, title]) => '<div class="panel"><h3>' + title + '</h3><div class="chart-wrap"><canvas id="report-' + id + '"></canvas></div></div>').join("") +
      '</div><h3>Collections by plan</h3>' + table(["Plan", "Gross"], finance.plans.map((row) => [esc(row._id), money(row.gross)]), "No successful collections") +
      '<h3>Popular plans</h3>' + table(["Plan", "Active members"], members.popular.map((row) => [esc(row._id), row.count]), "No active plans") +
      '<h3>Expiring within seven days</h3>' + contactTable(members.expiring) +
      '<h3>Active members with no recent attendance</h3>' + contactTable(members.inactivity) + '</div>';
    const collection = finance.trend;
    chart("report-finance", collection.map((row) => row._id), [
      { label: "Gross INR", data: collection.map((row) => row.gross / 100), backgroundColor: "#1fce7e" },
      { label: "Refunds INR", data: collection.map((row) => row.refunds / 100), backgroundColor: "#ffa028" },
    ]);
    for (const [id, rows, label] of [["growth", members.growth, "Registrations"], ["visits", attendance.trend, "Check-ins"], ["hours", attendance.hours, "Check-ins by gym-local hour"]]) {
      chart("report-" + id, rows.map((row) => row._id), [{ label, data: rows.map((row) => row.count), backgroundColor: "#1fce7e" }]);
    }
  }
  async function load(live = false) {
    request?.abort();
    request = new AbortController();
    const current = AbortSignal.any([signal, request.signal]);
    if (!live) {
      destroy();
      $("#analytics-results", content).innerHTML = '<div class="skeleton"></div>';
    }
    const next = live && data ? { from: data.from, to: data.to, grouping: data.grouping, ...(state.method && { method: state.method }) } : params();
    try {
      const result = await api("/admin/analytics?" + new URLSearchParams(next), { signal: current });
      if (live && JSON.stringify(data) === JSON.stringify(result)) return;
      data = result;
      Object.assign(state, next, { from: result.from, to: result.to, method: next.method || "" });
      if (!live) {
        filters.elements.from.value = result.from;
        filters.elements.to.value = result.to;
      }
      destroy();
      draw(result);
      links();
    } catch (error) { if (!current.aborted && !live) $("#analytics-results", content).innerHTML = empty("Unable to load analytics", error.message); }
  }
  filters.addEventListener("submit", (event) => { event.preventDefault(); load(); });
  exports.addEventListener("input", links);
  exports.addEventListener("submit", (event) => event.preventDefault());
  $("[data-print-report]", exports).addEventListener("click", async (event) => {
    try {
      await busy(event.currentTarget, async () => {
        const report = await api(exportUrl("preview").slice(4));
        const sheet = document.createElement("section");
        sheet.className = "gym-report-print";
        sheet.innerHTML = '<header class="report-brand"><img src="/assets/logo.svg" alt="" width="30" height="30"><h1>GymPulse</h1></header><h2>'  + esc(exports.elements.type.value) + ' report</h2><p>' + esc(report.dates.from) +
          ' to ' + esc(report.dates.to) + ' · ' + report.rows.length + ' records</p>' +
          table(report.headers, report.rows.map((row) => row.map((value) => esc(value ?? "—"))), "No matching records");
        document.body.append(sheet);
        document.body.classList.add("printing-gym-report");
        try { window.print(); } finally { document.body.classList.remove("printing-gym-report"); sheet.remove(); }
      });
    } catch (error) { toast(error.message, "error"); }
  });
  links();
  onLive(["attendance", "membership", "finance"], () => load(true));
  await load();
};
