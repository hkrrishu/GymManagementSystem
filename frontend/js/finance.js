Gym.financeSection = async function ({ $, api, content, state, signal, onLive }) {
  const { field, pageHead, paymentTable, pagination, empty } = Gym;
  const base = "/admin/finance";
  content.innerHTML = pageHead("Payments", "Review membership payments and download invoices.") +
    '<section class="panel stack"><form class="toolbar" id="payment-filters">' +
    field("from", "From", state.from || "", "date") + field("to", "To", state.to || "", "date") +
    '<label class="field"><span>Status</span><select name="status"><option value="">All statuses</option><option value="paid">Paid</option>' +
    '<option value="pending">Pending</option><option value="failed">Failed</option><option value="cancelled">Cancelled</option><option value="rejected">Rejected</option></select></label>' +
    '<button class="button primary">Apply filters</button><a class="button secondary" id="payment-export">Download CSV</a></form>' +
    '<div id="payment-results" aria-live="polite"><div class="skeleton"></div></div></section>';
  const form = $("#payment-filters");
  form.elements.status.value = state.status || "";
  const host = $("#payment-results");
  let request;
  let filters = { from: state.from, to: state.to, status: state.status };
  let page = state.page || 1;

  async function load(next = page) {
    request?.abort();
    request = new AbortController();
    const current = AbortSignal.any([signal, request.signal]);
    const query = new URLSearchParams(Object.entries(filters).filter(([, value]) => value));
    try {
      const result = await api(base + "/report?" + query + "&page=" + next, { signal: current });
      if (next > 1 && !result.items.length) return load(next - 1);
      page = next;
      Object.assign(state, filters, { page, from: result.from, to: result.to });
      form.elements.from.value = result.from;
      form.elements.to.value = result.to;
      query.set("from", result.from);
      query.set("to", result.to);
      $("#payment-export").href = "/api" + base + "/export?" + query;
      host.innerHTML = paymentTable(result.items, true, result.timezone, true) + pagination(result, "payment-page");
    } catch (error) {
      if (!current.aborted) host.innerHTML = empty("Unable to load payments", error.message);
    }
  }

  form.addEventListener("submit", (event) => {
    event.preventDefault();
    filters = Object.fromEntries(new FormData(form));
    load(1);
  });
  host.addEventListener("click", (event) => {
    const control = event.target.closest("[data-action=payment-page]");
    if (control) load(Number(control.dataset.number));
  });
  onLive(["finance"], () => load());
  await load();
};
