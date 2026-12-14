Gym.analyticsSection = async function ({ $, api, content, state, signal, toast, onLive, dialog }) {
  const { esc, field, money, table, empty, busy, icon } = Gym;
  const periods = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["year", "This year"], ["custom", "Custom"]];
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const monthFormat = new Intl.DateTimeFormat("en-IN", { month: "short", timeZone: "UTC" });
  const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
  const decimals = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
  const percent = (value) => value == null ? "N/A" : decimals.format(value) + "%";
  const rate = (value, eligible) => percent(eligible ? 100 * value / eligible : null);
  const optionList = (name, label, values) => '<label class="field"><span>' + label + '</span><select name="' + name + '">' +
    values.map(([value, title]) => '<option value="' + value + '">' + title + '</option>').join("") + '</select></label>';
  let selected = state.preset || "30";
  let query = selected === "custom" ? { from: state.from, to: state.to } : { range: selected };
  let charts = [];
  let request;
  let data;

  content.innerHTML = `<section class="panel owner-analytics"><header class="owner-section-head analytics-head">
    <div><h1>Analytics</h1><p>Understand your gym's performance.</p></div>
    <button type="button" class="button secondary" data-export disabled>${icon("download")} Export</button></header>
    <div class="analytics-periods" role="group" aria-label="Reporting period">${periods.map(([key, label]) =>
      `<button type="button" class="analytics-period" data-period="${key}" aria-pressed="${key === selected}">${label}</button>`).join("")}</div>
    <form id="analytics-custom" class="toolbar" ${selected === "custom" ? "" : "hidden"}>
      ${field("from", "From", state.from || "", "date", { required: "" })}${field("to", "To", state.to || "", "date", { required: "" })}
      <button class="button primary">Apply dates</button></form>
    <div id="analytics-results" class="analytics-results" aria-live="polite"></div></section>`;
  const form = $("#analytics-custom");
  const host = $("#analytics-results");
  const exportButton = $("[data-export]");
  const destroy = () => { charts.forEach((chart) => chart.destroy()); charts = []; };
  signal.addEventListener("abort", destroy, { once: true });

  function heatmap(rows) {
    const counts = rows.flat();
    const peak = Math.max(...counts);
    const hours = Array.from({ length: 24 }, (_, hour) => hour);
    const earliest = hours.find((hour) => rows.some((row) => row[hour] > 0)) ?? 6;
    const latest = hours.findLast((hour) => rows.some((row) => row[hour] > 0)) ?? 22;
    const visible = hours.slice(Math.min(6, earliest), Math.max(22, latest) + 1);
    const tick = (hour) => (hour % 12 || 12) + " " + (hour < 12 ? "AM" : "PM");
    const axis = [0, .25, .5, .75, 1].map((fraction) => {
      const index = Math.round(fraction * (visible.length - 1));
      return `<span style="--position:${100 * (index + .5) / visible.length}%">${tick(visible[index])}</span>`;
    }).join("");
    return `<div class="attendance-heatmap" style="--hours:${visible.length}" role="table" aria-label="Check-ins by weekday and hour">
      ${rows.map((row, day) => `<div class="heatmap-row" role="row"><span role="rowheader">${weekdays[day]}</span>${visible.map((hour) => {
        const count = row[hour];
        const level = count ? Math.ceil(4 * count / peak) : 0;
        const title = weekdays[day] + " " + tick(hour) + " · " + count + (count === 1 ? " visit" : " visits");
        return `<span class="heatmap-cell heat-${level}" role="cell" aria-label="${title}" title="${title}"></span>`;
      }).join("")}</div>`).join("")}</div><div class="heatmap-axis" aria-hidden="true">${axis}</div>
      <div class="heatmap-legend">Quiet ${[0, 1, 2, 3, 4].map((level) => '<i class="heat-' + level + '" aria-hidden="true"></i>').join("")} Busy</div>`;
  }

  function chartCard(id, title, description) {
    return `<section class="analytics-card"><h2>${title}</h2><p>${description}</p>
      <div class="chart-wrap analytics-chart"><canvas id="${id}" role="img" aria-label="${title}"></canvas></div></section>`;
  }

  function drawChart(id, labels, values, { line = false, revenue = false, live = false } = {}) {
    const styles = getComputedStyle(document.documentElement);
    const canvas = $("#" + id);
    const accent = styles.getPropertyValue("--accent").trim();
    const muted = styles.getPropertyValue("--muted").trim();
    const grid = styles.getPropertyValue("--line").trim();
    const formatValue = (value) => revenue ? money(value * 100) : decimals.format(value);
    canvas.setAttribute("aria-label", canvas.getAttribute("aria-label") + " · " +
      labels.map((label, index) => label + " " + formatValue(values[index])).join(", "));
    if (!window.Chart) return;
    charts.push(new Chart(canvas, {
      type: line ? "line" : "bar",
      data: { labels, datasets: [{
        data: values, borderColor: accent, borderWidth: line ? 3 : 0, pointRadius: values.some(Boolean) ? 2 : 0, pointHoverRadius: 5,
        maxBarThickness: revenue ? 66 : 46, borderRadius: 7, borderSkipped: false, fill: line, tension: .32,
        backgroundColor: line ? "rgba(31,206,126,.11)" : values.map((_, index) =>
          revenue && index < values.length - 1 ? "#22563e" : accent),
      }] },
      options: {
        responsive: true, maintainAspectRatio: false, animation: live || Gym.reduced.matches ? false : { duration: 420 },
        scales: {
          x: { grid: { display: false }, ticks: { color: muted, maxRotation: 0, autoSkip: false } },
          y: {
            beginAtZero: true, grid: { color: grid }, border: { display: false, dash: revenue ? [5, 6] : [] },
            ticks: { color: muted, precision: 0, maxTicksLimit: 5, callback: (value) => revenue ? compact.format(value) : Number.isInteger(value) ? value : "" },
          },
        },
        plugins: { legend: { display: false }, tooltip: { callbacks: { label: (point) => formatValue(point.raw) } } },
      },
    }));
  }

  function draw(result, live) {
    const { renewal, retention, monthlyRevenue, memberGrowth, attendanceHours, attendanceWeekdays } = result;
    const growth = percent(result.revenueGrowth);
    const cards = [
      ["Revenue growth", (result.revenueGrowth > 0 ? "+" : "") + growth, "vs previous period"],
      ["Member retention", rate(retention.retained, retention.eligible), "30-day retention"],
      ["Renewal rate", rate(renewal.renewed, renewal.eligible), "Eligible memberships"],
      ["Average daily visits", result.averageDailyVisits == null ? "N/A" : decimals.format(result.averageDailyVisits), "Per opening day"],
    ];
    const plans = result.popularPlans.map((plan) => {
      const share = 100 * plan.count / result.activeMemberships;
      return `<div class="plan-share"><div><span>${esc(plan.planName)}</span><span>${percent(share)}</span></div>
        <progress aria-label="${esc(plan.planName)} share of active memberships" max="100" value="${share}"></progress></div>`;
    }).join("") || '<p class="member-tab-empty">No active memberships.</p>';
    host.innerHTML = '<div class="analytics-metrics">' + cards.map(([label, value, caption]) =>
      `<article class="analytics-metric"><h2>${label}</h2><strong>${esc(value)}</strong><p>${caption}</p></article>`).join("") + '</div>' +
      chartCard("monthly-revenue", "Monthly revenue performance", "Revenue comparison over six months") +
      `<section class="analytics-card"><h2>Peak attendance hours</h2><p>Identify the busiest times of the week</p>${heatmap(attendanceHours)}</section>
      <section class="analytics-card"><h2>Membership plan popularity</h2><div class="plan-shares">${plans}</div></section>` +
      chartCard("member-growth", "Member growth", "New registrations by month") +
      chartCard("weekday-attendance", "Attendance by weekday", "Check-ins during the selected period");
    const monthLabel = (row) => monthFormat.format(new Date(row.month + "-01T00:00:00Z"));
    drawChart("monthly-revenue", monthlyRevenue.map(monthLabel), monthlyRevenue.map((row) => row.amountPaise / 100), { revenue: true, live });
    drawChart("member-growth", memberGrowth.map(monthLabel), memberGrowth.map((row) => row.count), { line: true, live });
    drawChart("weekday-attendance", weekdays, attendanceWeekdays, { live });
  }

  async function load(live = false) {
    if (live && request) return;
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const current = AbortSignal.any([signal, controller.signal]);
    if (!live) {
      destroy();
      exportButton.disabled = true;
      host.innerHTML = '<div class="skeleton"></div>';
    }
    try {
      const result = await api("/admin/analytics?" + new URLSearchParams(query), { signal: current });
      if (live && JSON.stringify(data) === JSON.stringify(result)) return;
      data = result;
      destroy();
      draw(result, live);
      exportButton.disabled = false;
      if (selected !== "custom") {
        form.elements.from.value = result.from;
        form.elements.to.value = result.to;
      }
      Object.assign(state, { preset: selected, from: result.from, to: result.to });
    } catch (error) {
      if (!current.aborted && !live) host.innerHTML = empty("Unable to load analytics", error.message);
    } finally {
      if (request === controller) request = undefined;
    }
  }

  $(".analytics-periods").addEventListener("click", (event) => {
    const button = event.target.closest("[data-period]");
    if (!button) return;
    selected = button.dataset.period;
    for (const chip of Gym.all("[data-period]", content)) chip.setAttribute("aria-pressed", String(chip === button));
    form.hidden = selected !== "custom";
    if (selected === "custom") return form.elements.from.focus();
    query = { range: selected };
    load();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    query = Object.fromEntries(new FormData(form));
    load();
  });

  exportButton.addEventListener("click", () => {
    const range = { from: data.from, to: data.to };
    const modal = dialog("Export reports", `<form class="stack">
      ${optionList("type", "Report", [["analytics", "Analytics"], ["members", "Members"], ["memberships", "Memberships"], ["payments", "Payments"], ["attendance", "Attendance"]])}
      ${field("q", "Member name or email", "", "search")}
      ${optionList("status", "Status", [["", "All"], ["active", "Active account"], ["inactive", "Inactive account"], ["current", "Current membership"], ["expired", "Expired membership"], ["paid", "Paid"], ["pending", "Pending"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["rejected", "Rejected"]])}
      <div class="form-actions"><a class="button secondary" data-file="csv">Download CSV</a><a class="button secondary" data-file="xlsx">Download XLSX</a>
      <button class="button secondary" type="button" data-print>Print report</button></div></form>`);
    const exports = $("form", modal);
    const statuses = { members: ["active", "inactive"], memberships: ["current", "expired"], payments: ["paid", "pending", "failed", "cancelled", "rejected"] };
    function exportUrl(format) {
      const { type, q, status } = Object.fromEntries(new FormData(exports));
      return "/admin/reports/" + type + "?" + new URLSearchParams({ ...range, format, ...(q && { q }), ...(status && { status }) });
    }
    function links() {
      const { q, status, type } = exports.elements;
      q.disabled = type.value === "analytics";
      const allowed = statuses[type.value] || [];
      if (!allowed.includes(status.value)) status.value = "";
      status.disabled = !allowed.length;
      for (const option of status.options) option.hidden = Boolean(option.value) && !allowed.includes(option.value);
      for (const link of Gym.all("[data-file]", exports)) link.href = "/api" + exportUrl(link.dataset.file);
    }
    exports.addEventListener("input", links);
    exports.addEventListener("submit", (event) => event.preventDefault());
    $("[data-print]", exports).addEventListener("click", async (event) => {
      try {
        await busy(event.currentTarget, async () => {
          const type = exports.elements.type.value;
          const report = await api(exportUrl("preview"));
          const sheet = document.createElement("section");
          sheet.className = "gym-report-print";
          sheet.innerHTML = '<header class="report-brand"><img src="/assets/logo.svg" alt="" width="30" height="30"><h1>GymPulse</h1></header><h2>' +
            esc(type) + ' report</h2><p>' + esc(report.dates.from) + ' to ' + esc(report.dates.to) + '</p>' +
            table(report.headers, report.rows.map((row) => row.map((value) => esc(value ?? "—"))), "No matching records");
          document.body.append(sheet);
          document.body.classList.add("printing-gym-report");
          try { window.print(); } finally { document.body.classList.remove("printing-gym-report"); sheet.remove(); }
        });
      } catch (error) { toast(error.message, "error"); }
    });
    links();
  });
  onLive(["attendance", "membership", "finance"], () => load(true));
  await load();
};
