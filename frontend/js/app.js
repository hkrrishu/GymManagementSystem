(() => {
  const $ = (selector, root = document) => root.querySelector(selector);
  const all = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const esc = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]);
  const icon = (name) => '<svg class="icon" aria-hidden="true"><use href="/assets/icons.svg#' + esc(name) + '"></use></svg>';
  const reduced = matchMedia("(prefers-reduced-motion: reduce)");
  const money = (value) => new Intl.NumberFormat("en-IN", {
    style: "currency", currency: "INR", maximumFractionDigits: value % 100 === 0 ? 0 : 2,
  }).format(value / 100);
  const date = (value, timeZone = "Asia/Kolkata") => value ? new Intl.DateTimeFormat("en-IN", {
    day: "numeric", month: "short", year: "numeric", timeZone,
  }).format(new Date(value)) : "—";
  const time = (value, timeZone = "Asia/Kolkata") => value ? new Intl.DateTimeFormat("en-IN", {
    hour: "numeric", minute: "2-digit", timeZone,
  }).format(new Date(value)) : "—";
  const dateKey = (value) => value ? date(value + "T12:00:00Z", "UTC") : "—";
  const initials = (name) => name.trim().split(/\s+/).slice(0, 2).map((piece) => Array.from(piece)[0]).join("").toUpperCase();
  const brand = () => '<a class="brand" href="/" aria-label="GymPulse home"><img src="/assets/logo.svg" alt=""><span class="brand-text">GymPulse</span></a>';
  async function api(path, options = {}) {
    const { method = "GET", body, signal } = options;
    const binary = body instanceof Blob;
    const response = await fetch("/api" + path, {
      method, signal, credentials: "same-origin",
      headers: body === undefined ? undefined : { "Content-Type": binary ? "application/octet-stream" : "application/json" },
      body: body === undefined || binary ? body : JSON.stringify(body),
    });
    const data = await response.json().catch(() => null);
    if (!response.ok) throw Object.assign(new Error(data?.message || "The request could not be completed"), { status: response.status });
    if (data === null) throw new Error("The server returned an unexpected response");
    return data;
  }

  let profilePromise;
  function session() {
    if (!profilePromise) {
      profilePromise = api("/user/profile").then((data) => data.user).catch((error) => {
        if (error.status === 401) return null;
        profilePromise = undefined;
        throw error;
      });
    }
    return profilePromise;
  }

  function home(user) { return user.role === "admin" ? "/admin.html" : "/dashboard.html"; }

  function nextPath(path, user) {
    if (typeof path !== "string" || !path.startsWith("/") || /^\/[/\\]/.test(path)) return home(user);
    const url = new URL(path, location.origin);
    const allowed = user.role === "admin" ? ["/admin.html"] : [
      "/attendance.html", "/dashboard.html", "/profile.html", "/membership.html", "/trainers.html", "/payment-success.html", "/support.html",
    ];
    return url.origin === location.origin && allowed.includes(url.pathname) ? url.pathname + url.search + url.hash : home(user);
  }

  function loginUrl(path = location.pathname + location.search + location.hash) {
    return "/login.html?next=" + encodeURIComponent(path);
  }

  let stopHeader;
  function header() {
    const host = $("[data-header]");
    if (!host) return;
    host.innerHTML = `<div class="shell header-inner">${brand()}
      <nav id="site-nav" class="site-nav" aria-label="Main navigation">
        <a href="/#features">Features</a><a href="/membership.html">Memberships</a><a href="/trainers.html">Trainers</a><a class="mobile-menu" href="/login.html">Log in</a>
      </nav>
      <div class="site-actions"><span class="flex items-center gap-1" data-site-account><a href="/login.html" class="button ghost">Log in</a><a href="/signup.html" class="button primary">Join GymPulse ${icon("arrow-up-right")}</a></span>
      <button type="button" class="icon-button mobile-menu" data-nav-toggle aria-label="Open menu" aria-controls="site-nav" aria-expanded="false">${icon("menu")}</button></div></div>`;
    const current = location.pathname;
    all(".site-nav a", host).find((link) => link.getAttribute("href") === current)?.setAttribute("aria-current", "page");
    if (document.body.dataset.page !== "auth") {
      session().then((user) => {
        if (user) {
          $("[data-site-account]", host).innerHTML = '<a class="button primary" href="' + home(user) + '">Dashboard ' + icon("arrow-up-right") + "</a>";
          $(".site-nav .mobile-menu", host).hidden = true;
        }
      }).catch(() => {});
    }
    const update = () => host.classList.toggle("scrolled", window.scrollY > 6);
    addEventListener("scroll", update, { passive: true });
    stopHeader = () => removeEventListener("scroll", update);
    update();
  }

  function footer() {
    const host = $("[data-footer]");
    if (host) host.innerHTML = `<div class="shell footer-inner"><div>${brand()}<p>Train. Track. Transform.</p></div>
      <nav class="footer-links" aria-label="Footer"><a href="/#features">Features</a><a href="/membership.html">Memberships</a><a href="/trainers.html">Trainers</a><a href="/attendance.html">Check in</a><a href="/#gym-tour">Book a tour</a></nav></div>`;
  }

  const ownerSections = [
    ["dashboard", "Dashboard", "layout-dashboard"], ["analytics", "Analytics", "activity"], ["operations", "Gym operations", "settings"], ["members", "Members", "users"], ["plans", "Membership plans", "ticket"],
    ["trainers", "Trainers", "dumbbell"], ["attendance", "Attendance", "calendar-check"], ["payments", "Payments", "wallet"],
    ["support", "Member support", "circle-help"], ["tours", "Gym tours", "calendar"],
  ];
  const memberSections = [
    ["/dashboard.html", "Dashboard", "layout-dashboard"], ["/membership.html", "Memberships", "ticket"],
    ["/trainers.html", "Trainers", "dumbbell"], ["/attendance.html", "Check in", "scan-line"], ["/profile.html", "Profile", "user-round"],
    ["/support.html", "Support", "circle-help"],
  ];

  function avatar(user) {
    return '<span class="avatar profile-avatar" aria-hidden="true">' + esc(initials(user.name)) +
      (user.photoUrl ? '<img src="' + esc(user.photoUrl) + '" alt="">' : "") + '</span>';
  }
  document.addEventListener("error", (event) => {
    if (event.target.matches?.(".profile-avatar img")) event.target.remove();
  }, true);

  function workspace(user) {
    document.body.classList.add("workspace");
    const owner = user.role === "admin";
    const links = (owner ? ownerSections : memberSections).map(([key, label, symbol]) => {
      const href = owner ? "/admin.html?view=" + key : key;
      return `<a href="${href}" data-section="${key}" title="${label}">${icon(symbol)}<span class="nav-text">${label}</span></a>`;
    }).join("");
    const main = $("#main");
    main.insertAdjacentHTML("beforebegin", `<div class="workspace-grid">
      <button type="button" class="sidebar-backdrop" tabindex="-1" aria-label="Close navigation"></button>
      <aside class="sidebar" id="workspace-nav">${brand()}<span class="micro-label sidebar-role">${owner ? "OWNER WORKSPACE" : "MEMBER PORTAL"}</span>
      <nav class="sidebar-nav" aria-label="Workspace navigation">${links}</nav>
      <div class="sidebar-bottom"><a href="/" title="Website">${icon("arrow-left")}<span class="nav-text">Website</span></a>
      <button type="button" data-logout title="Log out">${icon("log-out")}<span class="nav-text">Log out</span></button></div></aside>
      <div class="workspace-content"><header class="workspace-top"><div>
        <button type="button" class="icon-button workspace-mobile-open" data-workspace-menu aria-label="Open navigation" aria-expanded="false" aria-controls="workspace-nav">${icon("menu")}</button>
        <button type="button" class="icon-button workspace-collapse" data-workspace-collapse aria-label="Collapse sidebar" aria-expanded="true" aria-controls="workspace-nav">${icon("panel-left")}</button>
        <span class="crumb"></span></div><div>${avatar(user)}<span class="top-name">${esc(user.name)}</span></div></header></div></div>`);
    $(".workspace-content").append(main);
    main.className = "workspace-main";
    stopHeader?.();
    $("[data-header]")?.remove();
    $("[data-footer]")?.remove();
    try {
      const collapsed = localStorage.getItem("gympulse-sidebar") === "collapsed";
      document.body.classList.toggle("collapsed", collapsed);
      $("[data-workspace-collapse]").setAttribute("aria-expanded", String(!collapsed));
      $("[data-workspace-collapse]").setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
    } catch {}
  }

  function toggleNav(button, open) {
    $("#site-nav")?.classList.toggle("open", open);
    button.setAttribute("aria-expanded", String(open));
    button.setAttribute("aria-label", open ? "Close menu" : "Open menu");
    button.innerHTML = icon(open ? "x" : "menu");
  }

  function toggleWorkspace(open) {
    const button = $("[data-workspace-menu]");
    if (!button) return;
    document.body.classList.toggle("menu-open", open);
    button.setAttribute("aria-expanded", String(open));
    if (open) $(".sidebar-nav a")?.focus();
    else button.focus();
  }

  function toast(message, type = "success") {
    const host = $("#toasts");
    if (!host) return;
    const node = document.createElement("div");
    node.className = "toast " + type;
    node.innerHTML = icon(type === "error" ? "circle-help" : "check-circle") + "<span>" + esc(message) + "</span>";
    host.append(node);
    setTimeout(() => node.remove(), 4800);
  }

  async function busy(button, task) {
    const original = button.innerHTML;
    button.disabled = true;
    button.innerHTML = '<span class="spinner" aria-hidden="true"></span> Please wait';
    try { return await task(); }
    finally {
      button.disabled = false;
      button.innerHTML = original;
    }
  }

  function validatePassword(password) {
    if (password.trim().length < 8 || new TextEncoder().encode(password).length > 72) {
      throw new Error("Use a password with at least 8 characters and at most 72 bytes");
    }
  }

  function feedback(form, message) {
    const area = $("[data-feedback]", form);
    if (!area) return;
    area.textContent = message || "";
    area.hidden = !message;
  }

  function setIcons() {
    for (const element of all("[data-icon]")) {
      element.innerHTML = icon(element.dataset.icon);
      element.removeAttribute("data-icon");
    }
  }

  const statusTones = new Map(Object.entries({
    success: ["active", "available", "present", "paid", "purchased", "approved", "resolved", "reviewed", "published", "completed", "successful"],
    danger: ["expired", "absent", "failed", "rejected", "revoked"],
    warning: ["expiring", "pending", "pending-cash", "cash-pending", "requested", "reserved", "open", "awaiting-payment", "awaiting-check-in"],
    info: ["processing", "in-progress", "unread", "scheduled"],
    training: ["training", "achievement"],
  }).flatMap(([tone, values]) => values.map((value) => [value, tone])));

  function statusTone(value) {
    return statusTones.get(value) || "neutral";
  }

  function status(value, label) {
    const labels = { revoked: "Revoked", none: "No membership", active: "Active", expiring: "Expiring soon", expired: "Expired", pending: "Pending", "pending-cash": "Awaiting approval",
      paid: "Paid", failed: "Failed", inactive: "Deactivated", cancelled: "Cancelled", upcoming: "Upcoming",
      "cash-pending": "Cash awaiting confirmation", processing: "Payment being verified", booked: "Booked", reserved: "Reserved",
      requested: "Requested", purchased: "Purchased", open: "Open", reviewed: "Reviewed", "in-progress": "In progress",
      resolved: "Resolved", closed: "Closed", approved: "Approved", rejected: "Rejected", completed: "Completed",
      "awaiting-payment": "Awaiting payment", published: "Published", draft: "Draft", unread: "Unread", read: "Read", scheduled: "Scheduled" };
    return '<span class="status" data-tone="' + statusTone(value) + '"><span class="status-dot" aria-hidden="true"></span>' + esc(label ?? labels[value] ?? value) + "</span>";
  }

  function empty(title, message = "", symbol = "activity") {
    return `<div class="empty">${icon(symbol)}<strong>${esc(title)}</strong>${message ? "<span>" + esc(message) + "</span>" : ""}</div>`;
  }

  function pageHead(title, description, action = "") {
    return `<header class="page-head"><div><h1>${esc(title)}</h1><p>${esc(description)}</p></div>${action}</header>`;
  }

  function table(headers, rows, message = "No records to display") {
    if (!rows.length) return empty(message);
    return '<div class="table-scroll" tabindex="0" role="region" aria-label="' + esc(headers[0]) + ' table"><table class="data-table"><thead><tr>' +
      headers.map((header) => '<th scope="col">' + esc(header) + "</th>").join("") + "</tr></thead><tbody>" +
      rows.map((row) => "<tr>" + row.map((cell) => "<td>" + cell + "</td>").join("") + "</tr>").join("") + "</tbody></table></div>";
  }

  function pagination(data, action) {
    const last = Math.max(1, Math.ceil(data.total / data.limit));
    if (last === 1 && data.page === 1) return "";
    return `<div class="pagination"><span>Page ${data.page} of ${last}</span>
      <button class="icon-button" aria-label="Previous page" data-action="${action}" data-number="${data.page - 1}" ${data.page <= 1 ? "disabled" : ""}>${icon("chevron-left")}</button>
      <button class="icon-button" aria-label="Next page" data-action="${action}" data-number="${data.page + 1}" ${data.page >= last ? "disabled" : ""}>${icon("chevron-right")}</button></div>`;
  }

  function dialog(title, content, variant = "") {
    const modal = document.createElement("dialog");
    modal.className = "modal " + variant;
    modal.setAttribute("aria-labelledby", "dialog-heading");
    modal.innerHTML = `<div class="modal-head"><h2 id="dialog-heading">${esc(title)}</h2><button type="button" class="icon-button" aria-label="Close dialog" data-close>${icon("x")}</button></div>${content}`;
    document.body.append(modal);
    modal.addEventListener("close", () => modal.remove(), { once: true });
    modal.addEventListener("click", (event) => {
      if (event.target.closest("[data-close]")) modal.close();
      if (event.target !== modal) return;
      const rect = modal.getBoundingClientRect();
      if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) modal.close();
    });
    modal.showModal();
    return modal;
  }

  function confirm(title, message, label = "Confirm", openDialog = dialog) {
    return new Promise((resolve) => {
      const modal = openDialog(title, `<p class="muted">${esc(message)}</p><div class="form-actions mt-4"><button type="button" class="button secondary" autofocus data-close>Cancel</button><button type="button" class="button danger" data-confirm>${esc(label)}</button></div>`);
      let confirmed = false;
      $("[data-confirm]", modal).addEventListener("click", () => { confirmed = true; modal.close(); });
      modal.addEventListener("close", () => resolve(confirmed));
    });
  }

  function field(name, label, value = "", type = "text", options = {}) {
    const attributes = Object.entries(options).map(([key, setting]) => key + '="' + esc(setting) + '"').join(" ");
    return `<label class="field"><span>${esc(label)}</span>${type === "textarea"
      ? '<textarea name="' + name + '" ' + attributes + ">" + esc(value) + "</textarea>"
      : '<input name="' + name + '" type="' + type + '" value="' + esc(value) + '" ' + attributes + ">"}</label>`;
  }

  function image(value, name) {
    let url;
    try { url = new URL(value); } catch { return icon("user-round"); }
    if (url.protocol !== "https:" || url.username || url.password || url.port || !url.hostname.includes(".") ||
        /^[\d.]+$/.test(url.hostname) || /(?:^|\.)(localhost|internal|local|test|invalid)$/.test(url.hostname)) return icon("user-round");
    return '<img src="' + esc(url.href) + '" alt="Portrait of ' + esc(name) + '" referrerpolicy="no-referrer" loading="lazy">';
  }

  function benefitsList(benefits) {
    return benefits?.length ? '<ul class="membership-benefits">' + benefits.map((benefit) =>
      '<li>' + icon("check") + '<span>' + esc(benefit) + '</span></li>').join("") + '</ul>' : "";
  }

  function membershipTable(items, timezone) {
    return table(["Plan", "Amount", "Purchased", "Starts", "Expires", "Duration", "Payment", "Type", "Status"],
      items.map((row) => [esc(row.planName), money(row.pricePaise), date(row.purchasedAt, timezone),
        date(row.startsAt, timezone), date(row.expiresAt, timezone), row.durationDays + " days",
        esc(row.cashReference || row.paymentId?.transactionId || row.paymentId?.orderId || "—"),
        row.purchaseType === "renewal" ? "Renewal" : "Initial purchase", status(row.status)]), "No membership purchases yet");
  }

  function planCard(plan, action = "", heading = "h3") {
    return `<article class="catalog-card"><span class="feature-icon">${icon("ticket")}</span><${heading}>${esc(plan.name)}</${heading}>
      <p>${esc(plan.description)}</p><strong class="card-price">${money(plan.pricePaise)}</strong><p>${plan.durationDays} days</p>${benefitsList(plan.benefits)}${action}</article>`;
  }

  function trainerCard(trainer, action = "", heading = "h3") {
    return `<article class="catalog-card"><div class="trainer-photo">${image(trainer.imageUrl, trainer.name)}</div><${heading}>${esc(trainer.name)}</${heading}>
      <span class="semantic-text" data-tone="training">${esc(trainer.specialization)}</span><p>${esc(trainer.bio)}</p>
      <strong class="card-price">${money(trainer.pricePaise)}</strong>${status("active")}${action}</article>`;
  }

  function trainerIdentity(trainer, detail = "") {
    const name = trainer.name || trainer.trainerName;
    return `<span class="avatar profile-avatar trainer-avatar semantic-icon" data-tone="training">${esc(initials(name))}${trainer.imageUrl ? image(trainer.imageUrl, name) : ""}</span>
      <div><h3>${esc(name)}</h3><p class="muted">${esc(trainer.specialization)}</p>
      ${trainer.experienceYears == null ? "" : '<p class="muted">' + trainer.experienceYears + (trainer.experienceYears === 1 ? " year" : " years") + ' of experience</p>'}${detail}</div>`;
  }

  function trainingDays(days = []) {
    const names = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
    const order = days.map((day) => (day + 6) % 7).sort((a, b) => a - b);
    if (!order.length) return "Schedule unavailable";
    if (order.length === 7) return "Every day";
    if (order.length > 2 && order.at(-1) - order[0] === order.length - 1) return names[(order[0] + 1) % 7] + " – " + names[(order.at(-1) + 1) % 7];
    return order.map((day) => names[(day + 1) % 7]).join(", ");
  }

  function trainingTime(start, range = false) {
    if (!start) return "—";
    const [hour, minute] = start.split(":").map(Number);
    const format = (value) => (value % 12 || 12) + (minute ? ":" + String(minute).padStart(2, "0") : "") + (value < 12 ? " AM" : " PM");
    return format(hour) + (range ? " – " + format((hour + 1) % 24) : "");
  }

  function paymentTable(items, owner = false, timezone = "Asia/Kolkata", showLinks = !owner) {
    const headings = [...(owner ? ["Member"] : []), "Plan", "Method", "Amount", "Date", "Reference", "Status", ...(showLinks ? ["Details"] : [])];
    const rows = items.map((item) => {
      const cash = item.method === "cash";
      let link = "—";
      if (item.status === "paid" && (item.membershipId || item.trainingSubscriptionId)) link = '<a class="text-link" href="/api/user/finance/receipts/' + esc(item._id) + '">Invoice</a>';
      else if (!owner && !cash && item.orderId && item.status !== "paid") link = '<a class="text-link" href="/payment-success.html?order_id=' + encodeURIComponent(item.orderId) + '">Check status</a>';
      return [
        ...(owner ? [esc(item.memberName || item.userId?.name || "Member")] : []), esc(item.planName) + (item.trainingId ? '<br><small class="semantic-text" data-tone="training">Personal training</small>' : ""), cash ? "Cash" : "Cashfree", money(item.amountPaise),
        date(item.paidAt || item.createdAt, timezone), esc(item.reference || item.transactionId || item.orderId),
        status(cash && item.status === "pending" ? "pending-cash" : item.status), ...(showLinks ? [link] : []),
      ];
    });
    return table(headings, rows, "No payments yet");
  }

  function pendingCashPanel(host, request, { api, confirm, toast }, onCancel) {
    host.hidden = !request;
    host.innerHTML = request ? `<section class="panel pending-cash-panel mb-3" data-tone="warning"><div class="panel-head"><h2>Cash payment request</h2>${status("pending-cash")}</div>
      <p><strong>${esc(request.planName)} · ${money(request.amountPaise)}</strong></p>
      <p class="muted">Pay the full amount at the gym. Your selected membership will be confirmed once the owner approves payment.</p>
      <button type="button" class="button secondary mt-3">Cancel request</button></section>` : "";
    $("button", host)?.addEventListener("click", async (event) => {
      const button = event.currentTarget;
      if (!await confirm("Cancel this cash request?", "You can choose a membership again after cancelling.", "Cancel request")) return;
      try {
        await busy(button, () => api("/payment/cash/" + request._id, { method: "DELETE" }));
        toast("Cash request cancelled");
        await onCancel();
      } catch (error) { toast(error.message, "error"); }
    });
  }

  function attendanceTable(items, timezone = "Asia/Kolkata") {
    return table(["Visit", "Check-in", "Recorded by"], items.map((item) => [
      dateKey(item.attendanceDate), '<span class="semantic-text" data-tone="info">' + time(item.checkedInAt, timezone) + "</span>",
      esc(item.source === "admin" ? "Owner" : "Member"),
    ]), "No attendance recorded");
  }

  document.addEventListener("click", async (event) => {
    const nav = event.target.closest("[data-nav-toggle]");
    const collapse = event.target.closest("[data-workspace-collapse]");
    if (nav) toggleNav(nav, nav.getAttribute("aria-expanded") !== "true");
    if (event.target.closest(".site-nav a") && $(".site-nav.open")) toggleNav($("[data-nav-toggle]"), false);
    if (event.target.closest("[data-workspace-menu],.sidebar-backdrop")) toggleWorkspace(!document.body.classList.contains("menu-open"));
    if (collapse) {
      const collapsed = document.body.classList.toggle("collapsed");
      collapse.setAttribute("aria-expanded", String(!collapsed));
      collapse.setAttribute("aria-label", collapsed ? "Expand sidebar" : "Collapse sidebar");
      try { localStorage.setItem("gympulse-sidebar", collapsed ? "collapsed" : "expanded"); } catch {}
    }
    const password = event.target.closest("[data-password-toggle]");
    if (password) {
      const input = $("#" + password.getAttribute("aria-controls"));
      const visible = input.type === "password";
      input.type = visible ? "text" : "password";
      password.innerHTML = icon(visible ? "eye-off" : "eye");
      password.setAttribute("aria-label", visible ? "Hide password" : "Show password");
      password.setAttribute("aria-pressed", String(visible));
    }
    const logout = event.target.closest("[data-logout]");
    if (logout) {
      try {
        await busy(logout, () => api("/user/logout", { method: "POST" }));
        location.replace("/");
      } catch (error) {
        if (error.status === 401) location.replace("/login.html");
        else toast(error.message, "error");
      }
    }
  });

  document.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return;
    const toggle = $("[data-nav-toggle][aria-expanded=true]");
    if (toggle) { toggleNav(toggle, false); toggle.focus(); }
    if (document.body.classList.contains("menu-open")) toggleWorkspace(false);
  });
  matchMedia("(min-width: 821px)").addEventListener("change", (event) => {
    if (event.matches) {
      document.body.classList.remove("menu-open");
      $("[data-workspace-menu]")?.setAttribute("aria-expanded", "false");
      const toggle = $("[data-nav-toggle]");
      if (toggle) toggleNav(toggle, false);
    }
  });

  function errorPanel(host, error, retry = () => location.reload()) {
    host.innerHTML = empty("Unable to load this page", error.message, "circle-help") +
      '<button class="button secondary mt-3" type="button" data-reload>Try again</button>';
    $("[data-reload]", host).addEventListener("click", retry);
  }

  header();
  footer();
  setIcons();
  window.Gym = { $, all, esc, icon, reduced, money, date, time, dateKey, api, session, home, nextPath, loginUrl, workspace, toggleWorkspace, initials, avatar, ownerSections, memberSections, pages: {},
    toast, busy, feedback, validatePassword, status, statusTone, empty, pageHead, table, pagination, dialog, confirm, field, planCard, trainerCard, trainerIdentity, trainingDays, trainingTime, benefitsList, membershipTable, paymentTable, pendingCashPanel, attendanceTable, errorPanel };
})();
