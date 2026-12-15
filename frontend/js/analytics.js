Gym.analyticsSection = async function ({ $, api, content, state, signal, toast, onLive, dialog }) {
  const { esc, field, money, table, empty, busy, icon } = Gym;
  const periods = [["7", "7 days"], ["30", "30 days"], ["90", "90 days"], ["year", "This year"], ["custom", "Custom"]];
  const weekdays = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
  const monthFormat = new Intl.DateTimeFormat("en-IN", { month: "short", year: "2-digit", timeZone: "UTC" });
  const dayFormat = new Intl.DateTimeFormat("en-IN", { day: "numeric", month: "short", timeZone: "UTC" });
  const shortMoney = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", notation: "compact", maximumFractionDigits: 1 });
  const compact = new Intl.NumberFormat("en-IN", { notation: "compact", maximumFractionDigits: 1 });
  const decimals = new Intl.NumberFormat("en-IN", { maximumFractionDigits: 1 });
  const percent = (value) => decimals.format(value) + "%";
  const rate = (value, eligible) => eligible ? 100 * value / eligible : null;
  const optionList = (name, label, values) => '<label class="field"><span>' + label + '</span><select name="' + name + '">' +
    values.map(([value, title]) => '<option value="' + value + '">' + title + '</option>').join("") + '</select></label>';
  let selected = state.preset || "30";
  let appliedPreset = selected;
  let query = selected === "custom" ? { from: state.from, to: state.to } : { range: selected };
  let charts = [];
  let request;
  let refreshQueued = false;
  let data;

  content.innerHTML = `<section class="owner-analytics"><header class="owner-section-head analytics-head">
    <div><h1>Analytics</h1><p>Revenue, payments and gym performance.</p></div>
    <button type="button" class="button secondary" data-export disabled>${icon("download")} Export</button></header>
    <div class="analytics-periods" role="group" aria-label="Reporting period">${periods.map(([key, label]) =>
      `<button type="button" class="analytics-period" data-period="${key}" aria-pressed="${key === selected}">${label}</button>`).join("")}</div>
    <form id="analytics-custom" class="toolbar" ${selected === "custom" ? "" : "hidden"}>
      ${field("from", "From", state.from || "", "date", { required: "" })}${field("to", "To", state.to || "", "date", { required: "" })}
      <button class="button primary">Apply dates</button></form>
    <p class="analytics-report-range muted" data-report-range role="status"></p>
    <div id="analytics-results" class="analytics-results"></div></section>`;
  const form = $("#analytics-custom");
  const host = $("#analytics-results");
  const exportButton = $("[data-export]");
  const destroy = () => { charts.forEach((chart) => chart.destroy()); charts = []; };
  signal.addEventListener("abort", destroy, { once: true });

  function heatmap(rows) {
    const counts = rows.flat();
    const peak = Math.max(...counts);
    if (!peak) return '<div class="analytics-empty muted">— No check-ins during this period.</div>';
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

  function legend(series, total) {
    return '<ul class="analytics-legend">' + series.map(({ label, color, value }) =>
      `<li><span><i style="--series-color:${color}" aria-hidden="true"></i>${label}</span>
        ${value == null ? "" : '<span>' + money(value) + ' <small>' + percent(total ? 100 * value / total : 0) + '</small></span>'}</li>`).join("") + '</ul>';
  }

  function doughnutCard(id, title, center, series, total) {
    return `<section class="analytics-card"><h2>${title}</h2>
      <div class="chart-wrap analytics-chart analytics-ring ${total ? "" : "empty-ring"}">
        <canvas id="${id}" role="img" aria-label="${title}"></canvas>
        <div class="analytics-ring-center" aria-hidden="true"><strong title="${money(total)}">${shortMoney.format(total / 100)}</strong><span>${center}</span></div>
      </div>${legend(series, total)}</section>`;
  }

  function chart(id, labels, datasets, live, { currency = false, doughnut = false, line = false } = {}) {
    const canvas = $("#" + id);
    const root = getComputedStyle(canvas);
    const muted = root.getPropertyValue("--muted").trim();
    const grid = root.getPropertyValue("--owner-line").trim();
    const format = currency ? money : (value) => decimals.format(value);
    const series = doughnut ? labels.map((label, index) => label + " " + format(datasets[0].data[index])) :
      datasets.map((set) => set.label + " · " + labels.map((label, index) => label + " " + format(set.data[index])).join(", "));
    canvas.setAttribute("aria-label", canvas.getAttribute("aria-label") + " · " + series.join(" · "));
    if (!window.Chart || (doughnut && !datasets[0].data.some(Boolean))) return;
    charts.push(new Chart(canvas, {
      type: doughnut ? "doughnut" : line ? "line" : "bar",
      data: { labels, datasets },
      options: {
        responsive: true, maintainAspectRatio: false, animation: live || Gym.reduced.matches ? false : { duration: 420 },
        ...(doughnut ? { cutout: "72%", layout: { padding: 8 } } : { scales: {
          x: { grid: { display: false }, ticks: { color: muted, maxRotation: 0, maxTicksLimit: 12 } },
          y: {
            beginAtZero: true, grid: { color: grid }, border: { display: false, dash: currency ? [4, 5] : [] },
            ticks: { color: muted, precision: 0, maxTicksLimit: 5,
              callback: (value) => currency ? compact.format(value / 100) : Number.isInteger(value) ? value : "" },
          },
        } }),
        plugins: { legend: { display: false }, tooltip: {
          callbacks: { label: (point) => (doughnut ? point.label : point.dataset.label) + " · " + format(point.raw) },
        } },
      },
    }));
  }

  function shares(title, description, items, emptyMessage, tone = "success") {
    return `<section class="analytics-card" data-tone="${tone}"><h2>${title}</h2><p>${description}</p><div class="plan-shares">${items.length ?
      items.map(({ name, value, share }) => `<div class="plan-share"><div><span>${esc(name)}</span><span>${esc(value)}</span></div>
        <progress aria-label="${esc(name)}" aria-valuetext="${esc(value)}" max="100" value="${share}"></progress></div>`).join("") :
      '<p class="muted">— ' + emptyMessage + '</p>'}</div></section>`;
  }

  function draw(result, live) {
    const { breakdown, renewal, retention, monthlyRevenue, memberGrowth, attendanceHours, attendanceWeekdays } = result;
    const { memberships, training, total } = breakdown;
    const styles = getComputedStyle(host);
    const green = styles.getPropertyValue("--semantic-success").trim();
    const blue = styles.getPropertyValue("--semantic-info").trim();
    const purple = styles.getPropertyValue("--semantic-training").trim();
    const cards = [
      ["Total revenue", total.total, "wallet"], ["Gym membership revenue", memberships.total, "ticket"],
      ["Personal training revenue", training.total, "dumbbell"], ["Total cash collected", total.cash, "banknote"],
      ["Online payments", total.online, "credit-card"],
    ];
    const sources = [{ label: "Memberships", color: green, value: memberships.total }, { label: "Personal training", color: purple, value: training.total }];
    const methods = [{ label: "Online", color: green, value: total.online }, { label: "Cash", color: blue, value: total.cash }];
    const breakdownRows = [["Gym memberships", memberships], ["Personal training", training], ["Total", total]];
    const performance = [
      ["Revenue growth", result.revenueGrowth, "No revenue in the previous period", "Compared with the previous period"],
      ["Member retention", rate(retention.retained, retention.eligible), "No expiries with 30 days of follow-up", "Renewed within 30 days of expiry"],
      ["Renewal rate", rate(renewal.renewed, renewal.eligible), "No memberships expired in this period", "Renewed on or before expiry"],
    ];
    const performancePanel = `<section class="analytics-card"><h2>Performance</h2><div class="analytics-performance">${performance.map(([name, value, missing, caption]) =>
      `<div><h3>${name}</h3><strong class="semantic-text" data-tone="${value == null ? "neutral" : name !== "Revenue growth" ? "info" : value < 0 ? "danger" : "success"}">${value == null ? "—" : (name === "Revenue growth" && value > 0 ? "+" : "") + percent(value)}</strong>
      <p>${value == null ? missing : caption}</p></div>`).join("")}</div></section>`;
    const planShares = result.popularPlans.map((row) => ({ name: row.planName,
      value: decimals.format(row.count), share: 100 * row.count / result.activeMemberships }));
    const paidBookings = result.popularTrainers.reduce((sum, row) => sum + row.count, 0);
    const trainerShares = result.popularTrainers.map((row) => ({ name: row.name,
      value: decimals.format(row.count), share: 100 * row.count / paidBookings }));
    const slotShares = result.slotUtilization.map((row) => {
      const share = 100 * row.occupied / row.capacity;
      return { name: row.name, value: row.occupied + " / " + row.capacity + " · " + percent(share), share };
    });

    host.innerHTML = '<div class="analytics-metrics">' + cards.map(([label, value, glyph]) =>
      `<article class="analytics-metric">${icon(glyph)}<h2>${label}</h2><strong>${money(value)}</strong></article>`).join("") + '</div>' +
      '<div class="analytics-columns">' + doughnutCard("revenue-sources", "Revenue sources", "Total revenue", sources, total.total) +
      doughnutCard("payment-methods", "Payment methods", "Collected", methods, total.total) + '</div>' +
      `<section class="analytics-card monthly-revenue-card"><h2>Monthly revenue</h2>${legend(sources.map(({ label, color }) => ({ label, color })))}
      <div class="chart-wrap analytics-chart"><canvas id="monthly-revenue" role="img" aria-label="Monthly revenue by source"></canvas></div></section>` +
      `<section class="analytics-card revenue-breakdown"><h2>Revenue breakdown</h2><div class="table-scroll" role="region" aria-label="Revenue breakdown" tabindex="0">
      <table class="data-table"><thead><tr>${["Source", "Cash", "Online", "Total"].map((label) => '<th scope="col">' + label + '</th>').join("")}</tr></thead>
      <tbody>${breakdownRows.slice(0, 2).map(([name, row]) => '<tr><th scope="row">' + name + '</th>' +
        [row.cash, row.online, row.total].map((amount) => '<td>' + money(amount) + '</td>').join("") + '</tr>').join("")}</tbody>
      <tfoot><tr><th scope="row">Total</th>${[total.cash, total.online, total.total].map((amount) => '<td>' + money(amount) + '</td>').join("")}</tr></tfoot></table></div>
      <div class="revenue-adjustments"><span>Historical refunds <strong>${money(result.historicalRefundsPaise)}</strong></span>
      <span>Net after refunds <strong>${money(result.netRevenuePaise)}</strong></span></div></section>` +
      performancePanel + '<div class="analytics-columns">' +
      shares("Membership plan popularity", "Active memberships at the end of this period", planShares, "No active memberships at period end.") +
      shares("Trainer popularity", "Paid training bookings during this period", trainerShares, "No paid training bookings during this period.", "training") +
      '</div><div class="analytics-columns">' +
      `<section class="analytics-card"><h2>Peak attendance hours</h2><p>Check-ins in the gym’s local time</p>${heatmap(attendanceHours)}</section>` +
      chartCard("weekday-attendance", "Attendance by weekday", "Check-ins during the selected period") + '</div>' +
      '<div class="analytics-columns">' +
      shares("Trainer slot utilization", "Current slots used by paid assignments during this period", slotShares, "No enabled trainer slots within current opening hours.", "training") +
      chartCard("member-growth", "Member registration growth", "New registrations by " + memberGrowth.grouping) + '</div>';

    const bar = (label, data, color, maxBarThickness = 36) =>
      ({ label, data, backgroundColor: color, maxBarThickness, borderRadius: 4 });
    const monthLabel = (period) => monthFormat.format(new Date(period + "-01T00:00:00Z"));
    const registrationLabel = (row) => memberGrowth.grouping === "month" ? monthLabel(row.period) :
      dayFormat.format(new Date(row.period + "T00:00:00Z"));
    for (const [id, series] of [["revenue-sources", sources], ["payment-methods", methods]]) {
      chart(id, series.map((row) => row.label),
        [{ data: series.map((row) => row.value), backgroundColor: series.map((row) => row.color), borderWidth: 0 }], live,
        { currency: true, doughnut: true });
    }
    chart("monthly-revenue", monthlyRevenue.map((row) => monthLabel(row.month)), [
      bar("Memberships", monthlyRevenue.map((row) => row.memberships), green),
      bar("Personal training", monthlyRevenue.map((row) => row.training), purple),
    ], live, { currency: true });
    chart("weekday-attendance", weekdays, [bar("Check-ins", attendanceWeekdays, blue, 28)], live);
    chart("member-growth", memberGrowth.items.map(registrationLabel), [{
      label: "New members", data: memberGrowth.items.map((row) => row.count), borderColor: blue, borderWidth: 2,
      backgroundColor: blue + "1c", pointRadius: 2, pointHoverRadius: 5, fill: true, tension: .25,
    }], live, { line: true });
  }

  async function load(live = false) {
    if (live && request) {
      refreshQueued = true;
      return;
    }
    request?.abort();
    const controller = new AbortController();
    request = controller;
    const current = AbortSignal.any([signal, controller.signal]);
    host.setAttribute("aria-busy", "true");
    if (!live) {
      destroy();
      exportButton.disabled = true;
      host.innerHTML = '<div class="skeleton"></div>';
    }
    try {
      const result = await api("/admin/analytics?" + new URLSearchParams(query), { signal: current });
      if (current.aborted) return;
      if (live && JSON.stringify(data) === JSON.stringify(result)) return;
      data = result;
      destroy();
      draw(result, live);
      exportButton.disabled = false;
      $("[data-report-range]").textContent = Gym.dateKey(result.from) + " – " + Gym.dateKey(result.to) + " · " + result.timezone;
      if (selected !== "custom") {
        form.elements.from.value = result.from;
        form.elements.to.value = result.to;
      }
      Object.assign(state, { preset: appliedPreset, from: result.from, to: result.to });
    } catch (error) {
      if (!current.aborted && !live) host.innerHTML = empty("Unable to load analytics", error.message);
    } finally {
      if (request === controller) {
        request = undefined;
        host.removeAttribute("aria-busy");
        if (refreshQueued && !signal.aborted) {
          refreshQueued = false;
          load(true);
        }
      }
    }
  }

  $(".analytics-periods").addEventListener("click", (event) => {
    const button = event.target.closest("[data-period]");
    if (!button) return;
    selected = button.dataset.period;
    for (const chip of Gym.all("[data-period]", content)) chip.setAttribute("aria-pressed", String(chip === button));
    form.hidden = selected !== "custom";
    if (selected === "custom") return form.elements.from.focus();
    appliedPreset = selected;
    query = { range: selected };
    load();
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    appliedPreset = "custom";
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
  onLive(["attendance", "membership", "finance", "training", "gym"], () => load(true));
  await load();
};
