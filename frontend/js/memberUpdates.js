Gym.memberUpdates = async function ({ $, api, content, dialog, signal, toast, onLive }, timezone) {
  const { esc, dateKey, pagination, busy, empty, status } = Gym;
  const categoryTones = { training: "training", closure: "neutral", refund: "neutral" };
  const title = (value) => esc(value);
  const stamp = (value) => new Intl.DateTimeFormat("en-IN", { dateStyle: "medium", timeStyle: "short", timeZone: timezone }).format(new Date(value));
  const button = $("#member-notices", content);
  const count = $("#notice-count", content);
  const info = $("#gym-updates", content);
  const updates = info.parentElement;
  let current, visibleList;
  function items(records, placeholder, closure = false) {
    return records.length ? '<ul class="activity-list">' + records.map((record) => '<li><div><strong>' + title(record.title) +
      '</strong>' + (closure ? " " + status("closed", "Closure") : "") + '<p class="notice-copy">' + esc(record.message) + '</p>' + (closure ? '<small>' +
      dateKey(record.starts) + ' – ' + dateKey(record.ends) + '</small>' : "") + "</div></li>").join("") + "</ul>" : empty(placeholder);
  }
  async function notifications(page = 1, host) {
    const data = await api("/user/notifications?page=" + page);
    current = data;
    count.textContent = data.unread;
    count.hidden = !data.unread;
    button.setAttribute("aria-label", data.unread ? "Notifications, " + data.unread + " unread" : "Notifications");
    if (host) host.innerHTML = (data.items.length ? '<ul class="activity-list">' + data.items.map((row) => {
      return '<li><div><span class="micro-label semantic-text" data-tone="' + (categoryTones[row.category] || "info") + '">' +
        esc(row.category) + '</span><br><strong>' + title(row.title) + '</strong><p class="notice-copy">' + esc(row.message) +
        '</p><small>' + stamp(row.date) + '</small></div>' + status(row.readAt ? "read" : "unread") + '</li>';
    }).join("") + "</ul>" :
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
  const refreshGym = () => updates.open && api("/user/gym").then((data) => {
      info.innerHTML = '<div class="columns"><section><h3>Announcements</h3>' + items(data.announcements, "No published announcements") +
        '</section><section><h3>Upcoming holidays and closures</h3>' + items(data.closures, "No upcoming closures", true) +
        '</section></div><div class="columns mt-3"><section><h3>Gym rules</h3>' + items(data.rules, "No gym rules posted") +
        '</section><section><h3>Opening hours</h3><p class="muted">' +
        (data.schedule ? data.schedule.hours.map((row) => ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][row.weekday] +
          " " + esc(row.opens) + "–" + esc(row.closes)).join("<br>") || status("closed", "Closed all week") : "Opening hours have not been configured") +
        '</p></section></div>';
    }).catch((error) => { if (!signal.aborted) info.innerHTML = empty("Unable to load gym updates", error.message); });
  updates.addEventListener("toggle", () => {
    if (updates.open && !info.innerHTML) info.innerHTML = '<div class="skeleton"></div>';
    refreshGym();
  });
  onLive(["gym"], refreshGym);
  onLive(["notifications"], () => notifications(visibleList ? current?.page || 1 : 1, visibleList));
  await notifications().catch(() => {
    if (!signal.aborted) button.setAttribute("aria-label", "Notifications, unread count unavailable");
  });
};
