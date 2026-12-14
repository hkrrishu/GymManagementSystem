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

  Gym.pages.catalogue = async function catalogueSection(context) {
    const { $, api, content: main, route, user, state, signal: viewSignal, toast, dialog, errorPanel, animate, onLive } = context;
    const { icon, esc, date, status, loginUrl, pageHead, empty, planCard, trainerCard, pagination, busy, feedback } = Gym;
    const path = route.selected;
    const trainers = path === "/trainers.html";
    const myMemberships = !trainers && user?.role === "user";
    let overview;
    let membership;
    let pendingCash;
    let paymentTerms;
    let request;
    const requested = new Set();

    function action(item) {
      const label = trainers ? "Register interest" : membership?.reason === "renewal" ? "Renew with this plan" : "Choose plan";
      if (!user) return '<a class="button secondary" href="' + loginUrl(path) + '">Log in to ' + (trainers ? "register interest" : "join") + " " + icon("arrow-right") + "</a>";
      if (user.role !== "user") return "";
      if (trainers && requested.has(item._id)) return '<span class="status requested">' + icon("check") + " Interest recorded</span>";
      if (!trainers && pendingCash) return '<a class="button secondary" href="#pending-cash">View cash request</a>';
      if (!trainers && membership && !membership.allowed) return '<a class="button secondary" href="#my-plan">View my membership ' + icon("arrow-right") + "</a>";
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
      overview = await api("/user/dashboard");
      membership = overview.renewal;
      pendingCash = overview.pendingCash;
      paymentTerms = overview.paymentTerms;
      for (const row of overview.trainings) if (row.status === "requested" && row.trainerId) requested.add(String(row.trainerId._id));
    }
    const title = trainers ? "Find your trainer" : "Find your membership";
    const description = trainers ? "Explore coaches by specialization and tell the gym who you’d like to train with." :
      "Browse active plans and see what each membership includes.";
    main.innerHTML = pageHead(title, description) + (myMemberships ? '<div class="stack mb-4" id="my-memberships">' +
      '<section class="panel" id="my-plan"></section><details class="panel" id="membership-history"><summary>Membership history</summary>' +
      '<div data-membership-history class="mt-3" aria-live="polite"></div></details></div>' : "") +
      '<div id="pending-cash" aria-live="polite" hidden></div><div id="catalogue" class="catalog-grid" aria-live="polite"></div><div id="catalogue-paging"></div>';

    function drawMyPlan() {
      const { membership: plan, upcoming, timezone, renewal, membershipStatus } = overview;
      const dateTime = (value) => date(value, timezone) + " · " + Gym.time(value, timezone);
      const periodDetails = (period) => `<dl class="detail-grid"><div><dt>Starts</dt><dd>${dateTime(period.startsAt)}</dd></div>
        <div><dt>Expires</dt><dd>${dateTime(period.expiresAt)}</dd></div></dl>${Gym.benefitsList(period.benefits)}`;
      let renewalMessage = "";
      if (renewal.reason === "renewal" && renewal.allowed) renewalMessage = "You can renew now. The next period starts when your current plan ends.";
      else if (renewal.opensAt) renewalMessage = (upcoming ? "Next renewal opens " : "Renewal opens ") + dateTime(renewal.opensAt) + ".";
      $("#my-plan").innerHTML = `<div class="panel-head"><h2>My plan</h2>${status(membershipStatus)}</div>
        ${plan ? `<h3>${esc(plan.planName)}</h3>${periodDetails(plan)}` : '<p class="muted">Choose a membership from the plans below.</p>'}
        ${upcoming ? `<div class="notice info mt-3"><strong>${esc(upcoming.planName)}</strong> ${status("upcoming")}${periodDetails(upcoming)}</div>` : ""}
        ${renewalMessage ? '<p class="muted mt-3">' + esc(renewalMessage) + '</p>' : ""}`;
    }

    let historyRequest;
    async function loadHistory(page = state.historyPage || 1) {
      historyRequest?.abort();
      const controller = new AbortController();
      historyRequest = controller;
      const signal = AbortSignal.any([viewSignal, controller.signal]);
      const host = $("[data-membership-history]");
      state.historyPage = page;
      host.setAttribute("aria-busy", "true");
      try {
        const data = await api("/user/memberships?page=" + page, { signal });
        if (!signal.aborted) host.innerHTML = Gym.membershipTable(data.items, overview.timezone) + pagination(data, "membership-page");
      } catch (error) {
        if (!signal.aborted) errorPanel(host, error, () => loadHistory(page));
      } finally {
        if (historyRequest === controller) host.removeAttribute("aria-busy");
      }
    }
    function drawPending() {
      Gym.pendingCashPanel($("#pending-cash"), pendingCash, context, async () => {
        pendingCash = null;
        drawPending();
        await load(state.page || 1);
      });
    }
    if (myMemberships) {
      const history = $("#membership-history");
      history.addEventListener("toggle", () => { if (history.open) loadHistory(); });
      history.addEventListener("click", (event) => {
        const control = event.target.closest("[data-action=membership-page]");
        if (control) loadHistory(Number(control.dataset.number));
      });
      drawMyPlan();
      drawPending();
      onLive(["finance", "membership"], async () => {
        overview = await api("/user/dashboard");
        const changed = pendingCash?._id !== overview.pendingCash?._id || membership.allowed !== overview.renewal.allowed || membership.reason !== overview.renewal.reason;
        pendingCash = overview.pendingCash;
        membership = overview.renewal;
        drawMyPlan();
        if (history.open) loadHistory();
        if (changed) {
          drawPending();
          await load(state.page || 1);
        }
      });
    }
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
          const card = item.closest(".catalog-card");
          const modal = dialog($("h2", card).textContent, `<form class="stack">
            <p class="card-price">${esc($(".card-price", card).textContent)}</p>
            <label class="check-field"><input type="checkbox" name="acceptTerms" required> <span>I acknowledge that ${esc(paymentTerms.charAt(0).toLowerCase() + paymentTerms.slice(1))}</span></label>
            <div class="form-feedback" data-feedback role="alert" hidden></div>
            <div class="form-actions"><button class="button primary" value="online">Pay Online</button>
            <button class="button secondary" value="cash">Pay Cash</button></div></form>`);
          const form = $("form", modal);
          let submitting = false;
          form.addEventListener("submit", async (event) => {
            event.preventDefault();
            if (submitting) return;
            submitting = true;
            feedback(form);
            const submitter = event.submitter || $("button", form);
            try {
              await busy(submitter, async () => {
                const body = { planId: id, acceptTerms: form.elements.acceptTerms.checked };
                if (submitter.value === "cash") {
                  pendingCash = await api("/payment/cash", { method: "POST", body });
                  modal.close();
                  drawPending();
                  $("#pending-cash").scrollIntoView({ block: "nearest" });
                  await load(state.page || 1);
                  return;
                }
                const checkout = await loadCashfree();
                const order = await api("/payment/create-order", { method: "POST", body });
                viewSignal.throwIfAborted();
                const result = await checkout({ mode: order.mode }).checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: "_self" });
                if (result?.error) throw new Error(result.error.message || "Cashfree could not open checkout");
              });
            } catch (error) { if (!viewSignal.aborted) feedback(form, error.message); }
            finally { submitting = false; }
          });
        }
      } catch (error) {
        if (error.status !== 401) toast(error.message, "error");
      }
    });
    await load(state.page || 1);
  };
})();
