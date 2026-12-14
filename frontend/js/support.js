Gym.pages.support = async function ({ route, content, api, $, dialog, state, signal, errorPanel, toast, onLive }) {
  const { busy, date, esc, feedback, field, pageHead, pagination, status, table } = Gym;
  const owner = route.page === "admin";
  const tours = route.selected === "tours";
  const root = owner ? "/admin/" : "/user/";
  const labels = { feedback: "Feedback", tickets: "Support tickets", tours: "Gym tours" };
  const categories = { feedback: ["feedback", "complaint", "suggestion"], tickets: ["membership", "payment", "attendance", "account", "other"] };
  const statuses = { feedback: ["open", "reviewed", "resolved"], tickets: ["open", "in-progress", "resolved", "closed"],
    tours: ["pending", "approved", "rejected", "cancelled", "completed"] };
  const priorities = ["low", "normal", "high"];
  const select = (key, label, options, value = "") => `<label class="field"><span>${label}</span><select name="${key}">${options.map((item) =>
    `<option value="${esc(item)}" ${value === item ? "selected" : ""}>${esc(item || "All")}</option>`).join("")}</select></label>`;
  const message = (key, label, req = true) => field(key, label, "", "textarea", { maxlength: 2000, ...(req && { required: "" }) });
  state.kind ||= tours ? "tours" : "tickets";
  state.filters ||= {};
  state.page ||= 1;
  let items = [];
  let pending;
  let openTicket;

  const formDialog = (title, body, save, done) => {
    const modal = dialog(title, `<form class="stack">${body}<div data-feedback class="form-feedback" aria-live="polite" hidden></div><button class="button primary" type="submit">Save</button></form>`);
    const form = modal.querySelector("form");
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      const button = form.querySelector('button[type="submit"]');
      try {
        await busy(button, () => save(Object.fromEntries(new FormData(form))));
        modal.close();
        toast("Saved successfully");
        await done();
      } catch (error) { feedback(form, error.message); }
    });
    return modal;
  };
  function create() {
    const kind = state.kind;
    const isTicket = kind === "tickets";
    formDialog(isTicket ? "Open a support ticket" : "Send feedback",
      field("subject", "Subject", "", "text", { required: "", maxlength: 120 }) +
      select("category", "Category", categories[kind]) +
      (isTicket ? select("priority", "Priority", priorities, "normal") : field("rating", "Rating (optional)", "", "number", { min: 1, max: 5 })) +
      message(isTicket ? "description" : "message", isTicket ? "Description" : "Message"),
      (body) => {
        if ("rating" in body) {
          if (body.rating) body.rating = Number(body.rating);
          else delete body.rating;
        }
        return api(root + kind, { method: "POST", body });
      }, () => { state.page = 1; return load(); });
  }
  async function detail(item) {
    const kind = state.kind;
    const path = root + kind + "/" + item._id;
    const save = (body) => api(path, { method: "PUT", body });
    if (kind === "tickets") {
      const ticket = await api(path);
      const conversation = (ticket) => `<p>${status(ticket.status)}</p><div class="support-message"><strong>Original request</strong><p>${esc(ticket.description)}</p></div>` +
        ticket.replies.map((reply) => `<div class="support-message"><strong>${reply.author === "owner" ? "GymPulse owner" : "Member"} · ${date(reply.date)}</strong><p>${esc(reply.message)}</p></div>`).join("");
      const thread = `<div data-conversation>${conversation(ticket)}</div>`;
      const editable = owner || !["resolved", "closed"].includes(ticket.status);
      const modal = editable ? formDialog(ticket.subject, thread + (owner ? select("status", "Status", statuses.tickets, ticket.status) : "") +
        message("message", "Reply", !owner), save, load) : dialog(ticket.subject, thread);
      openTicket = async () => {
        const fresh = await api(path);
        if (!modal.open) return;
        modal.querySelector("[data-conversation]").innerHTML = conversation(fresh);
        if (!owner && editable) modal.querySelector('button[type="submit"]').disabled = ["closed", "resolved"].includes(fresh.status);
      };
      modal.addEventListener("close", () => { openTicket = undefined; }, { once: true });
      return;
    }
    if (kind === "feedback") {
      const body = `<div class="support-message"><p>${esc(item.message)}</p>${item.rating ? "<p>Rating: " + item.rating + "/5</p>" : ""}
        ${item.response ? "<strong>Owner response</strong><p>" + esc(item.response) + "</p>" : ""}</div>`;
      if (!owner) return dialog(item.subject, body);
      return formDialog(item.subject, body + select("status", "Status", statuses.feedback, item.status) +
        field("response", "Owner response", item.response, "textarea", { maxlength: 2000 }), save, load);
    }
    const actions = { pending: ["approve", "reject", "reschedule", "cancel"], approved: ["reschedule", "cancel", "complete"] }[item.status];
    const body = `<div class="support-message"><p>${esc(item.email)} · ${esc(item.phone)}</p><p>${esc(item.date)} · ${esc(item.time)} (gym time)</p><p>${esc(item.message)}</p></div>`;
    if (!actions) return dialog(item.name, body);
    const modal = formDialog(item.name, body + select("action", "Action", actions) + `<div data-slot hidden>${
      field("date", "New date", item.date, "date") + field("time", "New start time (30-minute slots)", item.time, "time", { step: 1800 })
    }</div>`, save, load);
    const action = modal.querySelector("select[name=action]");
    const slot = action.form.querySelector("[data-slot]");
    action.addEventListener("change", () => { slot.hidden = action.value !== "reschedule"; });
  }
  function render() {
    const kind = state.kind;
    const f = state.filters;
    content.innerHTML = pageHead(tours ? "Gym tours" : "Member support", tours ? "Manage visitor bookings and tour times." :
      "Open a support ticket or share feedback about the gym.", owner ? "" :
      '<button class="button primary" data-new>' + (kind === "tickets" ? "Open ticket" : "Send feedback") + "</button>") +
      (tours ? "" : `<div class="form-actions" role="group" aria-label="Member support sections">${["tickets", "feedback"].map((key) =>
        `<button class="btn ${key === kind ? "btn-primary" : "btn-secondary"}" data-kind="${key}" aria-pressed="${key === kind}">${labels[key]}</button>`).join("")}</div>`) +
      `<section class="panel support-panel"><form class="filters" data-filter>
      ${field("q", "Search", f.q || "", "search", { maxlength: 80 })}${select("status", "Status", ["", ...statuses[kind]], f.status)}
      ${tours ? "" : select("category", "Category", ["", ...categories[kind]], f.category)}
      ${kind === "tickets" ? select("priority", "Priority", ["", ...priorities], f.priority) : ""}
      <button class="button secondary">Apply filters</button></form><div data-records aria-live="polite"></div></section>`;
  }
  async function load() {
    const kind = state.kind;
    const host = $("[data-records]");
    pending?.abort();
    const current = new AbortController();
    pending = current;
    const query = new URLSearchParams({ page: state.page, limit: 12, ...state.filters });
    host.setAttribute("aria-busy", "true");
    if (!host.firstChild) host.innerHTML = '<div class="skeleton loading-panel" aria-label="Loading records"></div>';
    try {
      const data = await api(root + kind + "?" + query, { signal: current.signal });
      if (current.signal.aborted) return;
      items = data.items;
      const headers = [tours ? "Visitor" : "Subject", ...(owner && !tours ? ["Member"] : []),
        "Status", tours ? "Tour slot" : kind === "tickets" ? "Updated" : "Submitted", "Details"];
      host.innerHTML = table(headers, items.map((item) => [
        esc(tours ? item.name : item.subject) + (item.reference ? "<br><small>" + esc(item.reference) + "</small>" : ""),
        ...(owner && !tours ? [esc(item.userId?.name || "Member")] : []), status(item.status),
        tours ? esc(item.date + " · " + item.time) : date(kind === "tickets" ? item.updatedAt : item.createdAt),
        `<button class="button secondary" data-detail="${esc(item._id)}">View</button>`,
      ]), "No " + labels[kind].toLowerCase() + " to display") + pagination(data, "support-page");
    } catch (error) {
      if (!current.signal.aborted && !signal.aborted) errorPanel(host, error, load);
    } finally {
      if (pending === current) host.removeAttribute("aria-busy");
    }
  }
  content.addEventListener("click", async (event) => {
    const button = event.target.closest("button");
    if (!button) return;
    if (button.dataset.kind && button.dataset.kind !== state.kind) {
      state.kind = button.dataset.kind;
      state.page = 1;
      state.filters = {};
      render();
      await load();
    }
    if (button.hasAttribute("data-new")) create();
    if (button.dataset.action === "support-page") {
      state.page = Number(button.dataset.number);
      await load();
    }
    if (button.dataset.detail) {
      try { await detail(items.find((item) => item._id === button.dataset.detail)); }
      catch (error) { toast(error.message, "error"); }
    }
  }, { signal });
  content.addEventListener("submit", (event) => {
    if (!event.target.matches("[data-filter]")) return;
    event.preventDefault();
    state.filters = Object.fromEntries([...new FormData(event.target)].filter(([, value]) => value.trim()));
    state.page = 1;
    load();
  }, { signal });
  render();
  onLive(tours ? ["tours"] : ["support", "feedback"], (topics) => {
    if (topics.has("*") || topics.has(state.kind === "tickets" ? "support" : state.kind)) {
      return Promise.all([load(), openTicket?.()]);
    }
  });
  await load();
};
