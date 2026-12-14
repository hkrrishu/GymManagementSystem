(() => {
  const { $, all, session, home, loginUrl, workspace, pages, ownerSections, memberSections } = Gym;
  const main = $("#main");
  const owner = document.body.dataset.screen === "admin";
  const sections = owner ? ownerSections : memberSections;
  const memberPages = {
    "/support.html": ["support", "Member support"],
    "/dashboard.html": ["dashboard", "Member dashboard"],
    "/profile.html": ["dashboard", "My profile"],
    "/membership.html": ["catalogue", "Memberships"],
    "/trainers.html": ["catalogue", "Trainers"],
    "/attendance.html": ["attendance", "Check in"],
    "/payment-success.html": ["payment", "Payment status"],
  };

  let user;
  let active;
  let settings;
  const viewState = new Map();
  let source;
  let connected = false;
  let liveTimer;
  let retryTimer;
  const changed = new Set();

  function queueLive(topics) {
    for (const topic of topics) changed.add(topic);
    if (liveTimer) return;
    liveTimer = setTimeout(() => {
      liveTimer = undefined;
      const changedNow = new Set(changed);
      changed.clear();
      if (!active) return;
      const { live, controller } = active;
      for (const [callback, interests] of live) {
        if (changedNow.has("*") || interests.some((topic) => changedNow.has(topic))) {
          Promise.resolve().then(() => {
            if (!controller.signal.aborted) return callback(changedNow);
          }).catch((error) => {
            if (!controller.signal.aborted) console.warn("Dashboard refresh failed", error.message);
          });
        }
      }
    }, 300);
  }

  function connectLive() {
    if (source || !window.EventSource) return;
    source = new EventSource("/api/events");
    source.addEventListener("change", (event) => queueLive(JSON.parse(event.data)));
    source.addEventListener("error", () => {
      if (source?.readyState !== window.EventSource.CLOSED) return;
      source = undefined;
      if (!document.hidden && navigator.onLine && !retryTimer) {
        retryTimer = setTimeout(() => {
          retryTimer = undefined;
          if (!document.hidden) connectLive();
        }, 15000);
      }
    });
    source.addEventListener("open", () => {
      if (connected) queueLive(["*"]);
      connected = true;
    });
  }

  function routeFor(url) {
    const path = url.pathname.endsWith(".html") ? url.pathname : url.pathname + ".html";
    if (owner) {
      if (path !== "/admin.html") return null;
      const view = url.searchParams.get("view");
      const selected = sections.find(([key]) => key === (view === "overview" ? "dashboard" : view)) || sections[0];
      return { url, key: selected[0], selected: selected[0], title: selected[1], page: "admin" };
    }
    const match = memberPages[path];
    if (!match) return null;
    const [page, title] = match;
    const selected = page === "payment" ? "/membership.html" : path;
    const key = page === "payment" ? path + url.search : path;
    return { url, key, selected, title, page };
  }

  function makeView(route, content, retry, controller) {
    const { signal } = controller;
    const requests = new Map();
    if (!viewState.has(route.key)) viewState.set(route.key, {});
    const state = viewState.get(route.key);

    async function request(path, options = {}) {
      signal.throwIfAborted();
      const method = options.method || "GET";
      const read = method === "GET";
      const requestSignal = options.signal ? AbortSignal.any([signal, options.signal]) : signal;
      requestSignal.throwIfAborted();
      let pending;
      if (owner && path === "/admin/settings") {
        // The gym timezone is shared by all owner sections.
        settings ||= Gym.api(path).catch((error) => { settings = undefined; throw error; });
        pending = settings;
      } else if (read && !options.signal) {
        pending = requests.get(path);
        if (!pending) {
          pending = Gym.api(path, { ...options, signal }).finally(() => requests.delete(path));
          requests.set(path, pending);
        }
      } else {
        // A mutation already sent to the server can finish after navigation.
        pending = Gym.api(path, read ? { ...options, signal: requestSignal } : options);
      }

      try {
        const data = await pending;
        if (method === "PUT" && path === "/user/profile" && user) {
          Object.assign(user, data.user);
          $(".workspace-top .top-name").textContent = user.name;
          $(".workspace-top .avatar").outerHTML = Gym.avatar(user);
        }
        requestSignal.throwIfAborted();
        return data;
      } catch (error) {
        requestSignal.throwIfAborted();
        if (user && error.status === 401) location.replace(loginUrl());
        throw error;
      }
    }

    function dialog(...args) {
      signal.throwIfAborted();
      const modal = Gym.dialog(...args);
      const close = () => { if (modal.open) modal.close(); };
      signal.addEventListener("abort", close, { once: true });
      modal.addEventListener("close", () => signal.removeEventListener("abort", close), { once: true });
      return modal;
    }

    return {
      route, content, user, state, signal, api: request,
      onLive(topics, callback) {
        if (active?.controller === controller && !signal.aborted) active.live.set(callback, topics);
      },
      $: (selector, root = content) => $(selector, root),
      dialog,
      confirm: (title, message, label) => Gym.confirm(title, message, label, dialog),
      toast: (...args) => { if (!signal.aborted) Gym.toast(...args); },
      errorPanel: (host, error, recover = retry) => { if (!signal.aborted) Gym.errorPanel(host, error, recover); },
      animate(root = content) {
        if (signal.aborted) return;
        const dispose = window.GymMotion?.cards(root);
        if (dispose) signal.addEventListener("abort", dispose, { once: true });
      },
    };
  }

  function updateNavigation(route) {
    for (const link of all(".sidebar-nav [data-section]")) {
      if (link.dataset.section === route.selected) link.setAttribute("aria-current", "page");
      else link.removeAttribute("aria-current");
    }
    $(".workspace-top .crumb").textContent = sections.find(([key]) => key === route.selected)[1];
    document.title = route.title + " | GymPulse";
  }

  function scrollToAnchor(url, content) {
    if (!url.hash) return;
    let id;
    try { id = decodeURIComponent(url.hash.slice(1)); } catch { return; }
    const target = document.getElementById(id);
    if (target && content.contains(target)) target.scrollIntoView();
  }

  async function show(route, { focus = false, retry = false } = {}) {
    updateNavigation(route);
    if (!retry && active?.key === route.key) {
      active.url = route.url;
      if (active.ready) scrollToAnchor(route.url, main);
      return;
    }

    active?.controller.abort();
    const controller = new AbortController();
    const { signal } = controller;
    const current = { key: route.key, url: route.url, controller, ready: false, live: new Map() };
    active = current;

    const content = document.createElement("div");
    content.setAttribute("aria-busy", "true");
    main.replaceChildren(content);
    if (focus) {
      main.focus({ preventScroll: true });
      window.scrollTo({ top: 0, behavior: "instant" });
    }

    const loader = setTimeout(() => {
      if (!signal.aborted && !content.hasChildNodes()) {
        content.innerHTML = '<div class="skeleton loading-panel" role="status" aria-label="Loading section"></div>';
      }
    }, 120);
    signal.addEventListener("abort", () => clearTimeout(loader), { once: true });

    const view = makeView(route, content, () => show(routeFor(new URL(location.href)), { retry: true }), controller);
    try {
      await pages[route.page](view);
    } catch (error) {
      view.errorPanel(content, error);
    } finally {
      clearTimeout(loader);
      if (!signal.aborted) {
        current.ready = true;
        content.removeAttribute("aria-busy");
        content.classList.add("workspace-section-enter");
        scrollToAnchor(current.url, content);
      }
    }
  }

  function follow(event) {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const link = event.target.closest("a[href]");
    if (!link?.closest(".sidebar-nav, #main") || link.hasAttribute("download") || (link.target && link.target !== "_self")) return;
    const url = new URL(link.href, location.href);
    if (url.origin !== location.origin) return;
    const route = routeFor(url);
    if (!route) return;
    event.preventDefault();
    if (document.body.classList.contains("menu-open")) Gym.toggleWorkspace(false);
    if (url.href !== location.href) history.pushState(null, "", url);
    show(route, { focus: true });
  }

  async function init() {
    const route = routeFor(new URL(location.href));
    if (!route) return;
    const publicCatalogue = !owner && route.page === "catalogue";
    try {
      user = await session();
      if (publicCatalogue && user?.role !== "user") {
        await pages.catalogue(makeView(route, main, () => location.reload(), new AbortController()));
        return;
      }
      if (!user) { location.replace(loginUrl()); return; }
      if (user.role !== (owner ? "admin" : "user")) { location.replace(home(user)); return; }

      workspace(user);
      main.tabIndex = -1;
      document.addEventListener("click", follow);
      addEventListener("popstate", () => {
        const next = routeFor(new URL(location.href));
        if (next) {
          if (document.body.classList.contains("menu-open")) Gym.toggleWorkspace(false);
          show(next, { focus: true });
        }
      });
      show(route);
      connectLive();
      addEventListener("pagehide", () => {
        source?.close();
        source = undefined;
        clearTimeout(liveTimer);
        clearTimeout(retryTimer);
        retryTimer = undefined;
        liveTimer = undefined;
        changed.clear();
      });
      addEventListener("pageshow", connectLive);
      addEventListener("online", () => queueLive(["*"]));
      document.addEventListener("visibilitychange", () => {
        if (!document.hidden && source?.readyState !== window.EventSource?.OPEN) {
          if (source && source.readyState === window.EventSource.CLOSED) source = undefined;
          connectLive();
          queueLive(["*"]);
        }
      });
    } catch (error) {
      Gym.errorPanel(main, error);
    }
  }

  init();
})();
