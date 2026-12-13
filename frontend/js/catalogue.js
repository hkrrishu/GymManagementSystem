(() => {
  let cashfreeScript;
  function loadCashfree() {
    if (window.Cashfree) return Promise.resolve(window.Cashfree);
    if (!cashfreeScript) {
      cashfreeScript = new Promise((resolve, reject) => {
        const script = document.createElement("script");
        script.src = "https://sdk.cashfree.com/js/v3/cashfree.js";
        script.onload = () => window.Cashfree ? resolve(window.Cashfree) : reject(new Error("Checkout could not load"));
        script.onerror = () => { script.remove(); reject(new Error("Checkout could not load. Check your connection and try again.")); };
        document.head.append(script);
      }).catch((error) => { cashfreeScript = undefined; throw error; });
    }
    return cashfreeScript;
  }

  Gym.pages.catalogue = async function catalogueSection({
    $, api, content: main, route, user, state, signal: viewSignal, toast, dialog, errorPanel, animate,
  }) {
    const { icon, esc, loginUrl, pageHead, empty, planCard, trainerCard, pagination, busy } = Gym;
    const path = route.selected;
    const trainers = path === "/trainers.html";
    let membership;
    let request;
    const requested = new Set();

    function action(item) {
      const label = trainers ? "Register interest" : membership?.reason === "renewal" ? "Renew with this plan" : "Choose plan";
      if (!user) return '<a class="button secondary" href="' + loginUrl(path) + '">Log in to ' + (trainers ? "register interest" : "join") + " " + icon("arrow-right") + "</a>";
      if (user.role !== "user") return "";
      if (trainers && requested.has(item._id)) return '<span class="status requested">' + icon("check") + " Interest recorded</span>";
      if (!trainers && membership && !membership.allowed) return '<a class="button secondary" href="/dashboard.html">View my membership ' + icon("arrow-right") + "</a>";
      return '<button type="button" class="button primary" data-item="' + item._id + '">' + label + " " + icon("arrow-right") + "</button>";
    }

    async function load(page) {
      const host = $("#catalogue");
      if (request?.page === page) return;
      request?.controller.abort();
      const controller = new AbortController();
      request = { page, controller };
      const signal = AbortSignal.any([viewSignal, controller.signal]);
      state.page = page;
      host.innerHTML = '<div class="skeleton catalog-skeleton" role="status" aria-label="Loading catalogue"></div>';
      try {
        const data = await api((trainers ? "/trainers" : "/membership") + "?limit=12&page=" + page, { signal });
        host.innerHTML = data.items.map((row) => (trainers ? trainerCard : planCard)(row, action(row), "h2")).join("") ||
          empty(trainers ? "No trainers are listed yet" : "No membership plans are published yet", "Check back for availability.");
        $("#catalogue-paging").innerHTML = pagination(data, "catalogue-page");
        animate(host);
      } catch (error) {
        if (!signal.aborted) errorPanel(host, error, () => load(page));
      } finally {
        if (request?.controller === controller) request = undefined;
      }
    }

    if (user?.role === "user") {
      const overview = await api("/user/dashboard");
      membership = overview.renewal;
      for (const row of overview.trainings) if (row.status === "requested" && row.trainerId) requested.add(String(row.trainerId._id));
    }
    const title = trainers ? "Find your trainer" : "Find your membership";
    const description = trainers ? "Explore coaches by specialization and tell the gym who you’d like to train with." :
      "Browse active plans and see what each membership includes.";
    main.innerHTML = pageHead(title, description) +
      '<div id="catalogue" class="catalog-grid" aria-live="polite"></div><div id="catalogue-paging"></div>';
    main.addEventListener("click", async (event) => {
      const page = event.target.closest("[data-action=catalogue-page]");
      if (page) {
        await load(Number(page.dataset.number));
        if (!viewSignal.aborted) $("#catalogue").scrollIntoView({ block: "nearest" });
        return;
      }
      const item = event.target.closest("[data-item]");
      if (!item) return;
      const id = item.dataset.item;
      try {
        if (trainers) {
          const card = item.closest(".catalog-card");
          const name = $("h2", card).textContent;
          const modal = dialog("Register training interest", '<p class="muted">Send your interest in training with ' +
            esc(name) + '. The gym owner can see your request. There is no charge at this stage.</p><div class="form-actions mt-4"><button type="button" class="button secondary" data-close>Cancel</button><button type="button" class="button primary" data-request>Register interest</button></div>');
          const button = $("[data-request]", modal);
          button.addEventListener("click", async () => {
            try {
              await busy(button, () => api("/trainers/" + id + "/request", { method: "POST" }));
              requested.add(id);
              item.outerHTML = '<span class="status requested">' + icon("check") + " Interest recorded</span>";
              modal.close();
              toast("Training interest recorded");
            } catch (error) { toast(error.message, "error"); }
          });
        } else {
          await busy(item, async () => {
            const checkout = await loadCashfree();
            const order = await api("/payment/create-order", { method: "POST", body: { planId: id } });
            viewSignal.throwIfAborted();
            const result = await checkout({ mode: order.mode }).checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: "_self" });
            if (result?.error) throw new Error(result.error.message || "Cashfree could not open checkout");
          });
        }
      } catch (error) {
        if (error.status !== 401) toast(error.message, "error");
      }
    });
    await load(state.page || 1);
  };
})();
