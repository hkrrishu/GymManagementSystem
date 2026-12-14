Gym.memberUpdates = async function ({ $, api, content, dialog, signal, toast, onLive }, timezone) {
  const { esc, dateKey, icon, pagination, busy, empty } = Gym;
  const title = (value) => esc(value);
  const stamp = (value) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value));
  const portal = document.createElement("section");
  portal.className = "panel stack mt-3";
  portal.innerHTML = '<div class="panel-head"><h2>Gym updates</h2><button type="button" class="button secondary" id="member-notices">' +
    icon("bell") + ' Notifications<span id="notice-count" aria-live="polite"></span></button></div><div id="gym-updates"><div class="skeleton"></div></div>';
  content.append(portal);
  const button = $("#member-notices", portal);
  const count = $("#notice-count", portal);
  const header = $(".page-head", content);
  const checkIn = $("a", header);
  const actions = document.createElement("div");
  actions.className = "form-actions";
  actions.append(button);
  if (checkIn) actions.append(checkIn);
  header.append(actions);
  const info = $("#gym-updates", portal);
  let current, visibleList;
  function items(records, placeholder, closure = false) {
    return records.length ? '<ul class="activity-list">' + records.map((record) => '<li><div><strong>' + title(record.title) +
      '</strong><p class="notice-copy">' + esc(record.message) + '</p>' + (closure ? '<small>' +
      dateKey(record.starts) + ' – ' + dateKey(record.ends) + '</small>' : "") + "</div></li>").join("") + "</ul>" : empty(placeholder);
  }
  async function notifications(page = 1, host) {
    const data = await api("/user/notifications?page=" + page);
    current = data;
    count.textContent = data.unread ? " · " + data.unread + " unread" : "";
    if (host) host.innerHTML = (data.items.length ? '<ul class="activity-list">' + data.items.map((row) => '<li><div><span class="micro-label">' +
      esc(row.category) + '</span><br><strong>' + title(row.title) + '</strong><p class="notice-copy">' + esc(row.message) +
      '</p><small>' + stamp(row.date) + (row.readAt ? " · Read" : " · Unread") + '</small></div></li>').join("") + "</ul>" :
      empty("No notifications yet")) + pagination(data, "notice-page");
    return data;
  }
  button.addEventListener("click", () => {
    const modal = dialog("Notifications", '<button type="button" class="button secondary" data-read-all>Mark all as read</button><div data-notice-list class="mt-3"><div class="skeleton"></div></div>');
    const host = $("[data-notice-list]", modal);
    visibleList = host;
    modal.addEventListener("close", () => { visibleList = undefined; }, { once: true });
    const load = (page) => notifications(page, host).catch((error) => {
      if (!signal.aborted) host.innerHTML = empty("Unable to load notifications", error.message);
    });
    load(1);
    modal.addEventListener("click", async (event) => {
      const page = event.target.closest("[data-action=notice-page]");
      if (page) load(Number(page.dataset.number));
      const mark = event.target.closest("[data-read-all]");
      if (mark) {
        try {
          await busy(mark, () => api("/user/notifications/read", { method: "POST" }));
          await load(current?.page || 1);
        } catch (error) { toast(error.message, "error"); }
      }
    });
  });
  const refreshGym = () => api("/user/gym").then((data) => {
      info.innerHTML = '<div class="columns"><section><h3>Announcements</h3>' + items(data.announcements, "No published announcements") +
        '</section><section><h3>Upcoming holidays and closures</h3>' + items(data.closures, "No upcoming closures", true) +
        '</section></div><div class="columns mt-3"><section><h3>Gym rules</h3>' + items(data.rules, "No gym rules posted") +
        '</section><section><h3>Opening hours</h3><p class="muted">' +
        (data.schedule ? data.schedule.hours.map((row) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][row.weekday] +
          " " + esc(row.opens) + "–" + esc(row.closes)).join("<br>") || "Closed all week" : "Opening hours have not been configured") +
        '</p></section></div>';
    }).catch((error) => { if (!signal.aborted) info.innerHTML = empty("Unable to load gym updates", error.message); });
  onLive(["gym"], refreshGym);
  onLive(["notifications"], () => notifications(visibleList ? current?.page || 1 : 1, visibleList));
  await Promise.all([refreshGym(), notifications().catch((error) => { if (!signal.aborted) count.textContent = " · unavailable"; }),
  ]);
};
