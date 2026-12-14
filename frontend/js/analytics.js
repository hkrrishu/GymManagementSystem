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
  content.innerHTML = pageHead("Analytics", "Track gym revenue, membership and attendance.") +
    '<div class="stack"><form id="analytics-filters" class="panel toolbar">' +
    field("from", "From", state.from || "", "date") + field("to", "To", state.to || "", "date") +
    options("grouping", "Group trends by", [["daily", "Day"], ["weekly", "Week"], ["monthly", "Month"], ["yearly", "Year"]]) +
    '<button class="button primary">Apply filters</button></form><div id="analytics-results" aria-live="polite"></div>' +
    '<details class="panel"><summary>Reports and exports</summary><form id="analytics-export" class="toolbar mt-3">' +
    options("type", "Report", ["analytics", "members", "memberships", "payments", "attendance"].map((key) => [key, key[0].toUpperCase() + key.slice(1)])) +
    field("q", "Member name or email", "", "search") +
    options("status", "Status", [["", "All"], ["active", "Active account"], ["inactive", "Inactive account"], ["current", "Current membership"], ["expired", "Expired membership"], ["paid", "Paid"], ["pending", "Pending"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["rejected", "Rejected"]]) +
    '<a data-file="csv" class="button secondary">Download CSV</a><a data-file="xlsx" class="button secondary">Download XLSX</a>' +
    '<button class="button secondary" type="button" data-print-report>Print report</button></form></details></div>';
  const filters = $("#analytics-filters", content);
  const exports = $("#analytics-export", content);
  const statuses = { members: ["active", "inactive"], memberships: ["current", "expired"], payments: ["paid", "pending", "failed", "cancelled", "rejected"] };
  filters.elements.grouping.value = state.grouping || "daily";
  function params() {
    return Object.fromEntries([...new FormData(filters)].filter(([, value]) => value));
  }
  function exportUrl(format) {
    const { type, q, status } = Object.fromEntries(new FormData(exports));
    const selected = { ...(data ? { from: data.from, to: data.to, grouping: data.grouping } : params()), format };
    if (q) selected.q = q;
    if (statuses[type]?.includes(status)) selected.status = status;
    return base + type + "?" + new URLSearchParams(Object.entries(selected).filter(([, value]) => value));
  }
  const links = () => {
    const type = exports.elements.type.value;
    exports.elements.q.disabled = type === "analytics";
    const options = statuses[type] || [];
    const status = exports.elements.status;
    if (!options.includes(status.value)) status.value = "";
    status.disabled = !options.length;
    for (const option of status.options) option.hidden = option.value !== "" && !options.includes(option.value);
    for (const link of Gym.all("[data-file]", exports)) link.href = exportUrl(link.dataset.file);
  };
  function chart(id, title, rows, value, format, type) {
    const canvas = $("#" + id, content);
    if (!canvas || !window.Chart) return;
    const styles = getComputedStyle(document.documentElement);
    const muted = styles.getPropertyValue("--muted").trim();
    const line = styles.getPropertyValue("--line").trim();
    const accent = styles.getPropertyValue("--accent").trim();
    charts.push(new Chart(canvas, {
      type,
      data: { labels: rows.map((row) => row._id), datasets: [{
        label: title, data: rows.map(value), borderColor: accent,
        backgroundColor: type === "line" ? styles.getPropertyValue("--accent-bg").trim() : accent,
        fill: type === "line", tension: .25, borderRadius: 4,
      }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: !Gym.reduced.matches,
        scales: { x: { ticks: { color: muted }, grid: { display: false } },
          y: { beginAtZero: true, ticks: { color: muted, callback: format }, grid: { color: line } } },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (point) => format(point.raw) } } },
      },
    }));
  }
  function draw(result) {
    const { renewal, retention, revenueTrend, attendanceTrend } = result;
    const rate = (numerator, denominator) => denominator ? (100 * numerator / denominator).toFixed(1) + "%" : "—";
    const trend = (id, title, rows, format) => '<section class="panel stack"><h2>' + title + '</h2>' +
      (rows.length ? '<div class="chart-wrap"><canvas id="' + id + '" role="img" aria-label="' + title + '"></canvas></div>' +
        '<details><summary>View chart data</summary>' + table(["Period", "Total"], rows.map((row) =>
          [esc(row._id), esc(format(row))])) + '</details>' : empty("No activity in this period")) + '</section>';
    $("#analytics-results", content).innerHTML = '<div class="stack"><div class="metrics analytics-metrics">' + [
      ["Total revenue", money(result.totalRevenuePaise)], ["Active memberships", result.activeMemberships],
      ["New members", result.newMembers], ["Renewal rate", rate(renewal.renewed, renewal.eligible)],
    ].map(([name, value]) => '<article class="panel metric"><span>' + name + '</span><strong>' + esc(value) + '</strong></article>').join("") +
      '</div><div class="columns">' + trend("revenue-trend", "Revenue trend", revenueTrend, (row) => money(row.amountPaise)) +
      trend("attendance-trend", "Attendance trend", attendanceTrend, (row) => row.count) +
      '</div><div class="columns"><section class="panel stack"><h2>Popular membership plans</h2>' +
      table(["Plan", "Active memberships"], result.popularPlans.map((row) => [esc(row.planName), row.count]), "No active memberships") +
      '</section><section class="panel stack"><h2>Member retention</h2><div class="metric"><strong>' +
      rate(retention.retained, retention.eligible) + '</strong><span>30-day retention</span></div><p class="muted">' +
      (retention.eligible ? retention.retained + " of " + retention.eligible + " eligible memberships renewed within 30 days of expiry." :
        "No memberships in this period have been expired for 30 days.") + '</p></section></div></div>';
    chart("revenue-trend", "Revenue", revenueTrend, (row) => row.amountPaise / 100, (rupees) => money(rupees * 100), "line");
    chart("attendance-trend", "Check-ins", attendanceTrend, (row) => row.count, (count) => count, "bar");
  }
  async function load(live = false) {
    request?.abort();
    request = new AbortController();
    const current = AbortSignal.any([signal, request.signal]);
    if (!live) {
      destroy();
      $("#analytics-results", content).innerHTML = '<div class="skeleton"></div>';
    }
    const next = live && data ? { from: data.from, to: data.to, grouping: data.grouping } : params();
    try {
      const result = await api("/admin/analytics?" + new URLSearchParams(next), { signal: current });
      if (live && JSON.stringify(data) === JSON.stringify(result)) return;
      data = result;
      Object.assign(state, next, { from: result.from, to: result.to });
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
