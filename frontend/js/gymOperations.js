Gym.ownerOperations = async function ({ $, api, content, dialog, state, signal, toast, onLive }) {
  const { esc, field, empty, pageHead, pagination, table, feedback, busy, status } = Gym;
  const kinds = { announcement: "Announcements", closure: "Holidays and closures", schedule: "Weekly opening hours", rule: "Gym rules" };
  const weekdays = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  let rows = [];
  let request;
  state.kind ||= "announcement";
  state.page ||= 1;
  content.innerHTML = pageHead("Gym operations", "Manage announcements, closures, opening hours and member guidelines.") +
    '<section class="panel"><div class="form-actions">' + Object.entries(kinds).map(([key, title]) =>
      '<button type="button" class="button secondary" data-kind="' + key + '">' + title + "</button>").join("") +
    '</div><div class="mt-3"><button type="button" class="button primary" data-new>Add record</button></div>' +
    '<div id="operations-rows" class="mt-3"></div></section>';
  function action(label, operation, id) {
    return '<button type="button" class="button secondary" data-operation="' + operation + '" data-id="' + esc(id) + '">' + label + "</button>";
  }
  async function load(page = state.page) {
    request?.abort();
    request = new AbortController();
    const latest = AbortSignal.any([signal, request.signal]);
    const kind = state.kind;
    state.page = page;
    for (const button of Gym.all("[data-kind]", content)) button.setAttribute("aria-pressed", String(button.dataset.kind === kind));
    const host = $("#operations-rows", content);
    host.innerHTML = '<div class="skeleton"></div>';
    try {
      const data = await api("/admin/gym/" + kind + "?page=" + page, { signal: latest });
      rows = data.items;
      host.innerHTML = table(["Record", "Dates", "Details", "Actions"], rows.map((row) => [
        esc(row.title || "Weekly schedule") + (kind === "closure" ? "<br>" + status("closed", "Closure") : ""),
        esc([row.starts, row.ends].filter(Boolean).join(" to ")),
        row.hours ? row.hours.map((day) => weekdays[day.weekday] + " " + esc(day.opens) + "–" + esc(day.closes)).join("<br>") || status("closed", "Closed all week") :
          esc(row.message) + (row.archived ? "<br>" + status("archived", "Archived") :
            kind === "announcement" ? "<br>" + status(row.published ? "published" : "draft") : ""),
        '<div class="table-actions">' + action("Edit", "edit", row._id) +
        (kind === "announcement" && (!row.published || row.archived) ? action("Publish", "publish", row._id) : "") +
        (["rule", "announcement"].includes(kind) && !row.archived ? action("Archive", "archive", row._id) : "") + '</div>',
      ]), "No " + kinds[kind].toLowerCase() + " records") + pagination(data, "operation-page");
    } catch (error) { if (!latest.aborted) host.innerHTML = empty("Unable to load records", error.message); }
  }

  function edit(row) {
    const kind = state.kind;
    const schedule = kind === "schedule";
    const dateFields = ["announcement", "closure"].includes(kind);
    const hours = new Map((row?.hours || []).map((item) => [item.weekday, item]));
    const inputs = schedule ? field("starts", "Effective date (optional, defaults to tomorrow)", row?.starts, "date") +
      weekdays.map((day, index) => '<fieldset class="field-row"><legend>' + day + '</legend><label class="check-field"><input type="checkbox" name="open' + index +
      '" ' + (hours.has(index) ? "checked" : "") + '>Open</label>' +
      field("opens" + index, "Opens", hours.get(index)?.opens || "06:00", "time") +
      field("closes" + index, "Closes", hours.get(index)?.closes || "22:00", "time") + "</fieldset>").join("") :
      field("title", "Title", row?.title, "text", { required: "", maxlength: 100 }) +
      field("message", "Message", row?.message, "textarea", { maxlength: 2000 }) +
      (dateFields ? field("starts", kind === "announcement" ? "Publication date" : "Start date", row?.starts, "date", { required: "" }) +
        field("ends", kind === "announcement" ? "Expiry date (optional)" : "End date", row?.ends, "date", kind === "closure" ? { required: "" } : {}) : "");
    const modal = dialog((row ? "Edit " : "Add · ") + kinds[kind], '<form class="stack">' + inputs +
      '<div data-feedback class="form-feedback" role="alert" hidden></div><button class="button primary">Save</button></form>');
    const form = $("form", modal);
    form.addEventListener("submit", async (event) => {
      event.preventDefault();
      feedback(form);
      try {
        const values = Object.fromEntries(new FormData(form));
        const body = schedule ? { starts: values.starts, hours: weekdays.flatMap((_, index) => values["open" + index] ? [{
          weekday: index, opens: values["opens" + index], closes: values["closes" + index],
        }] : []) } : values;
        await busy(event.submitter, () => api("/admin/gym/" + kind + (row ? "/" + row._id : ""), { method: row ? "PUT" : "POST", body }));
        modal.close();
        toast("Gym record saved");
        await load(1);
      } catch (error) { feedback(form, error.message); }
    });
  }

  content.addEventListener("click", async (event) => {
    const control = event.target.closest("[data-kind],[data-new],[data-operation],[data-action=operation-page]");
    if (!control) return;
    if (control.dataset.kind) { state.kind = control.dataset.kind; load(1); return; }
    if (control.dataset.action === "operation-page") { load(Number(control.dataset.number)); return; }
    const row = rows.find((item) => item._id === control.dataset.id);
    if (control.hasAttribute("data-new") || control.dataset.operation === "edit") { edit(row); return; }
    try {
      await busy(control, () => api("/admin/gym/" + state.kind + "/" + row._id + "/visibility",
        { method: "POST", body: { action: control.dataset.operation } }));
      await load();
    } catch (error) { toast(error.message, "error"); }
  });
  onLive(["gym"], () => load());
  await load();
};
