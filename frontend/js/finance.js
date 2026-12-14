Gym.financeSection = async function financeSection({ $, api, content: main, dialog, confirm, toast, signal, onLive }) {
  const { esc, money, date, status, table, empty, pageHead, pagination, field, busy, feedback } = Gym;
  const base = "/admin/finance";
  const timezone = (await api("/admin/settings")).timezone;
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
  const button = (action, label, id = "") => '<button type="button" class="button secondary" data-finance="' + action + '" data-id="' + esc(id) + '">' + label + '</button>';
  const select = (name, label, options) => '<label class="field"><span>' + label + '</span><select name="' + name + '" aria-label="' + esc(label) + '">' +
    options.map(([value, title]) => '<option value="' + esc(value) + '">' + esc(title) + '</option>').join("") + '</select></label>';
  const asPaise = (value) => Math.round(Number(value) * 100);
  const amount = (max) => field("amount", "Amount (INR)", "", "number", { min: 0, max, step: ".01", required: "" });
  const timeField = () => field("date", "Payment date and time (" + timezone + ")", new Intl.DateTimeFormat("sv-SE", {
    timeZone: timezone, dateStyle: "short", timeStyle: "short",
  }).format(new Date()).replace(" ", "T"), "datetime-local", { required: "" });
  function iso(value) {
    const target = Date.parse(value + "Z");
    const formatter = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone, dateStyle: "short", timeStyle: "short" });
    let result = target;
    for (let i = 0; i < 3; i++) {
      const local = Date.parse(formatter.format(new Date(result)).replace(" ", "T") + "Z");
      if (local === target) return new Date(result).toISOString();
      result += target - local;
    }
    throw new Error("Choose a valid local payment time.");
  }
  let chart;
  let reportRows = [];
  let duesRows = [];
  let filters = { from: day.slice(0, 7) + "-01", to: day };
  let duesFilters = {};
  let reportRequest;
  let duesRequest;
  signal.addEventListener("abort", () => chart?.destroy(), { once: true });
  main.innerHTML = pageHead("Payments", "Collections, refunds and membership balances", button("purchase", "Record cash payment")) +
    '<div class="stack"><section class="panel stack"><form class="toolbar" id="finance-filters">' +
    field("from", "From", filters.from, "date", { required: "" }) + field("to", "To", filters.to, "date", { required: "" }) +
    select("method", "Method", [["", "All methods"], ["cash", "Cash"], ["cashfree", "Cashfree"]]) +
    select("status", "Transaction status", [["", "All statuses"], ["paid", "Successful"], ["pending", "Pending"], ["failed", "Failed"], ["cancelled", "Cancelled"], ["unpaid", "Unpaid"]]) +
    '<button class="button primary">Apply filters</button><a class="button secondary" id="finance-export">Export CSV</a></form>' +
    '<div id="finance-summary"></div><div class="panel-head"><h2>Revenue reports</h2>' +
    select("period", "Chart grouping", [["daily", "Daily"], ["monthly", "Monthly"]]) +
    '</div><div class="chart-wrap"><canvas id="finance-chart"></canvas></div><div id="finance-rows"></div></section>' +
    '<section class="panel stack"><div class="panel-head"><h2>Outstanding dues</h2></div><form class="toolbar" id="dues-filters">' +
    field("q", "Member name or email", "", "search") + select("due", "Due date", [["", "All balances"], ["overdue", "Past due"], ["undated", "No due date"]]) +
    '<button class="button secondary">Search dues</button></form><div id="finance-dues"></div></section></div>';
  let daily = [];
  function draw() {
    const monthly = $('[name="period"]', main).value === "monthly";
    const groups = new Map();
    for (const row of daily) {
      const label = monthly ? row._id.day.slice(0, 7) : row._id.day;
      const totals = groups.get(label) || { gross: 0, refunds: 0 };
      totals[row._id.type === "refund" ? "refunds" : "gross"] += row.amount / 100;
      groups.set(label, totals);
    }
    chart?.destroy();
    chart = new Chart($("#finance-chart", main), { type: "bar", data: {
      labels: [...groups.keys()], datasets: [
        { label: "Gross collections (INR)", data: [...groups.values()].map((x) => x.gross), backgroundColor: "#1fce7e" },
        { label: "Completed refunds (INR)", data: [...groups.values()].map((x) => x.refunds), backgroundColor: "#ffa028" },
      ],
    }, options: { responsive: true, maintainAspectRatio: false, animation: !Gym.reduced.matches } });
  }
  function receipt(row) {
    if (row.type !== "collection" || row.status !== "paid") return "";
    return '<a class="text-link" href="/api/user/finance/receipts/' + encodeURIComponent(row._id) + '">PDF receipt</a>';
  }
  let reportPage = 1, duesPage = 1;
  async function loadReport(page = 1) {
    reportPage = page;
    reportRequest?.abort();
    reportRequest = new AbortController();
    const current = AbortSignal.any([signal, reportRequest.signal]);
    const host = $("#finance-rows", main);
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
    host.innerHTML = '<div class="skeleton"></div>';
    try {
      const data = await api(base + "/report?" + query + "&page=" + page, { signal: current });
      $("#finance-export", main).href = base.replace("/admin", "/api/admin") + "/export?" + query;
      daily = data.days;
      draw();
      const sum = (type, method) => daily.filter((row) => row._id.type === type && (!method || row._id.method === method)).reduce((total, row) => total + row.amount, 0);
      const gross = sum("collection"), refunds = sum("refund");
      $("#finance-summary", main).innerHTML = '<div class="metrics">' + [
        ["Today’s gross", data.todayGross], ["This month’s gross", data.monthGross], ["Filtered gross", gross],
        ["Completed refunds", refunds], ["Net collections", gross - refunds], ["Cashfree collections", sum("collection", "cashfree")],
        ["Cash collections", sum("collection", "cash")], ["Outstanding dues", data.outstanding],
      ].map(([label, value]) => '<article class="panel metric"><span>' + label + '</span><strong>' + money(value) + '</strong></article>').join("") +
        '<article class="panel metric"><span>Successful collections</span><strong>' + daily.filter((r) => r._id.type === "collection").reduce((n,r) => n + r.count, 0) + '</strong></article></div>';
      reportRows = data.items;
      host.innerHTML = '<h2 class="mb-3">Transaction history</h2>' + table(["Date", "Member / plan", "Reference", "Type", "Method", "Amount", "Status", "Actions"], data.items.map((row) => [
        date(row.date, timezone), esc(row.memberName || row.userId) + "<br>" + esc(row.planName), esc(row.reference),
        esc(row.type) + (row.type === "refund" ? "<br>" + esc(row.note) + "<br>" + esc(row.source || row.providerReference || "") + "<br>" + (row.chargeDecision === "due" ? "Creates dues" : "Reduces charge") + " · " + (row.accessDecision === "revoke" ? "Revoke on completion" : "Keep access") : ""), esc(row.method), money(row.amountPaise), status(row.status),
        '<div class="table-actions">' + receipt(row) +
        (row.type === "collection" && row.status === "paid" ? button("refund", "Refund", row._id) : "") +
        (row.type === "refund" && row.status === "pending" && row.method === "cashfree" ? button("verify", "Verify / retry", row._id) : "") + '</div>',
      ]), "No transactions match these filters") + pagination(data, "finance-report-page");
    } catch (error) {
      if (!current.aborted) host.innerHTML = empty("Could not load transactions", error.message);
    }
  }
  async function loadDues(page = 1) {
    duesPage = page;
    duesRequest?.abort();
    duesRequest = new AbortController();
    const current = AbortSignal.any([signal, duesRequest.signal]);
    const host = $("#finance-dues", main);
    host.innerHTML = '<div class="skeleton"></div>';
    try {
      const data = await api(base + "/dues?" + new URLSearchParams({ ...duesFilters, page }), { signal: current });
      duesRows = data.items;
      host.innerHTML = '<p class="mb-2">Matching outstanding balance · ' + money(data.balance) + '</p>' +
        table(["Member", "Plan", "Original price", "Balance", "Due", "Actions"], data.items.map((row) => [
          esc(row.memberName), esc(row.planName), money(row.amountPaise), money(row.outstandingPaise),
          date(row.dueAt, "UTC"), '<div class="table-actions">' + button("collect", "Collect cash", row._id) + button("history", "History", row._id) + '</div>',
        ]), "No matching outstanding dues") + pagination(data, "finance-dues-page");
    } catch (error) { if (!current.aborted) host.innerHTML = empty("Could not load dues", error.message); }
  }
  function operation(title, endpoint, formHtml, prepare, confirmation) {
    const modal = dialog(title, '<form class="stack">' + formHtml +
      '<div data-feedback class="form-feedback" role="alert" hidden></div><button class="button primary">Continue</button></form>');
    const form = $("form", modal);
    let key = crypto.randomUUID(), last;
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback(form);
      try {
        const values = prepare(Object.fromEntries(new FormData(form)));
        const fingerprint = JSON.stringify(values);
        if (last && last !== fingerprint) key = crypto.randomUUID();
        last = fingerprint;
        await busy(event.submitter, async () => {
          if (!await confirm("Confirm " + title.toLowerCase(), confirmation)) return;
          const result = await api(endpoint, { method: "POST", body: { ...values, key } });
          modal.close();
          toast(result.status === "pending" ? "Refund awaiting provider confirmation" : "Financial record saved");
          await Promise.all([loadReport(), loadDues()]);
        });
      } catch (error) { feedback(form, error.message); }
    });
    return modal;
  }
  async function cashPurchase() {
    const plans = await api("/membership?limit=100");
    for (let page = 2; plans.items.length < plans.total && page <= 10000; page++) {
      const next = await api("/membership?limit=100&page=" + page);
      if (!next.items.length) break;
      plans.items.push(...next.items);
    }
    const modal = operation("Record cash payment", base + "/cash",
      field("memberSearch", "Find a member", "", "search") + select("userId", "Member", [["", "Search and select a member"]]) +
      select("planId", "Plan and price", plans.items.map((plan) => [plan._id, plan.name + " · " + money(plan.pricePaise)])) +
      amount(1000000) + timeField() + field("dueDate", "Due date (optional)", "", "date") +
      field("note", "Payment notes", "", "textarea", { maxlength: 500 }),
      ({ memberSearch, amount, date, ...values }) => ({ ...values, amountPaise: asPaise(amount), date: iso(date) }),
      "This activates the membership, or schedules an eligible renewal, and records any outstanding balance.");
    let searchRequest;
    const input = $('[name="memberSearch"]', modal);
    const members = async () => {
      searchRequest?.abort();
      searchRequest = new AbortController();
      const current = searchRequest.signal;
      try {
        const data = await api("/admin/members?status=active&limit=20&q=" + encodeURIComponent(input.value), { signal: current });
        $("[name=userId]", modal).innerHTML = '<option value="">Select a member</option>' + data.items.map((row) =>
          '<option value="' + row._id + '">' + esc(row.name + " · " + row.email) + "</option>").join("");
      } catch (error) { if (!current.aborted) feedback($("form", modal), error.message); }
    };
    modal.addEventListener("close", () => searchRequest?.abort(), { once: true });
    input.addEventListener("input", members);
    await members();
  }
  async function history(id) {
    const modal = dialog("Collection history", '<div id="account-history"><div class="skeleton"></div></div>', "wide");
    async function load(page) {
      const data = await api(base + "/accounts/" + id + "/entries?page=" + page);
      $("#account-history", modal).innerHTML = table(["Date", "Reference", "Type", "Amount", "Status", "Receipt"], data.items.map((row) => [
        date(row.date, timezone), esc(row._id), esc(row.type), money(row.amountPaise), status(row.status), receipt(row),
      ]), "No activity yet") + pagination(data, "finance-history-page");
    }
    modal.addEventListener("click", (event) => {
      const control = event.target.closest("[data-action=finance-history-page]");
      if (control) load(Number(control.dataset.number)).catch((error) => toast(error.message, "error"));
    });
    await load(1);
  }
  main.addEventListener("submit", (event) => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.target));
    if (event.target.id === "finance-filters") { filters = values; loadReport(); }
    if (event.target.id === "dues-filters") { duesFilters = values; loadDues(); }
  });
  $('[name="period"]', main).addEventListener("change", draw);
  main.addEventListener("click", async (event) => {
    const control = event.target.closest("[data-finance],[data-action]");
    if (!control) return;
    const { finance: action, id } = control.dataset;
    try {
      if (control.dataset.action === "finance-report-page") await loadReport(Number(control.dataset.number));
      if (control.dataset.action === "finance-dues-page") await loadDues(Number(control.dataset.number));
      if (action === "purchase") await busy(control, cashPurchase);
      if (action === "history") await busy(control, () => history(id));
      if (action === "collect") {
        const row = duesRows.find((item) => item._id === id);
        operation("Collect cash", base + "/accounts/" + id + "/collect", amount(row.outstandingPaise / 100) +
          timeField() + field("note", "Payment notes", "", "textarea"),
          ({ amount, date, note }) => ({ amountPaise: asPaise(amount), date: iso(date), note }),
          "This records a separate cash collection for the existing membership.");
      }
      if (action === "refund") {
        const row = reportRows.find((item) => item._id === id);
        operation("Refund payment", base + "/accounts/" + row.paymentId + "/refund", amount(row.amountPaise / 100) +
          (row.method === "cash" ? timeField() : "") + field("note", "Refund reason", "", "textarea", { required: "", maxlength: 500 }) +
          select("chargeDecision", "Accounting decision", [["", "Select"], ["reduce", "Reduce agreed charge"], ["due", "Add refunded amount to dues"]]) +
          select("accessDecision", "Membership access", [["", "Select"], ["keep", "Keep access"], ["revoke", "Revoke this membership"]]),
          ({ amount, date, ...values }) => ({ ...values, amountPaise: asPaise(amount),
            ...(row.method === "cash" ? { collectionId: id, date: iso(date) } : {}) }),
          row.method === "cash" ? "Confirm that cash has already been returned to the member." : "This requests a Cashfree refund. Changes apply only after provider verification.");
      }
      if (action === "verify") await busy(control, async () => {
        const result = await api(base + "/refunds/" + id + "/verify", { method: "POST" });
        toast("Refund status: " + result.status);
        await Promise.all([loadReport(), loadDues()]);
      });
    } catch (error) { toast(error.message, "error"); }
  });
  onLive(["finance"], () => Promise.all([loadReport(reportPage), loadDues(duesPage)]));
  await Promise.all([loadReport(), loadDues()]);
};
