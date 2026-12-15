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
    const { icon, esc, date, status, loginUrl, pageHead, empty, planCard, pagination, busy, feedback } = Gym;
    const path = route.selected;
    if (path === "/trainers.html") return trainerSection(context);
    const myMemberships = user?.role === "user";
    let overview;
    let membership;
    let pendingCash;
    let paymentTerms;
    let request;

    function action(item) {
      const label = membership?.reason === "renewal" ? "Renew with this plan" : "Choose plan";
      if (!user) return '<a class="button secondary" href="' + loginUrl(path) + '">Log in to join ' + icon("arrow-right") + "</a>";
      if (user.role !== "user") return "";
      if (pendingCash) return '<a class="button secondary" href="#pending-cash">View cash request</a>';
      if (membership && !membership.allowed) return '<a class="button secondary" href="#my-plan">View my membership ' + icon("arrow-right") + "</a>";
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
        const data = await api("/membership?limit=12&page=" + page, { signal });
        host.innerHTML = data.items.map((row) => planCard(row, action(row), "h2")).join("") ||
          empty("No membership plans are published yet", "Check back for availability.");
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
    }
    main.innerHTML = pageHead("Find your membership", "Browse active plans and see what each membership includes.") + (myMemberships ? '<div class="stack mb-4" id="my-memberships">' +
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
      } catch (error) {
        if (error.status !== 401) toast(error.message, "error");
      }
    });
    await load(state.page || 1);
  };

  async function trainerSection(context) {
    const { $, api, content: main, user, state, signal, dialog, confirm, toast, onLive, errorPanel } = context;
    const { esc, icon, money, date, status, busy, feedback, empty, pagination, trainerIdentity, trainingDays, trainingTime } = Gym;
    const member = user?.role === "user";
    const awaiting = ["pending", "approved", "cash-pending", "processing"];
    const requests = () => account?.items.filter((row) => awaiting.includes(row.status)) || [];
    const assignments = () => account?.items.filter((row) => ["active", "upcoming"].includes(row.status)) || [];
    let account;
    let directory;
    let identity;
    let page = state.page || 1;
    let request;

    main.innerHTML = `<section class="panel trainer-workspace"><header class="trainer-page-head"><h1>Find your trainer</h1>
      <p class="muted">Get expert guidance and achieve your fitness goals.</p></header>
      <div class="trainer-list" id="my-training"></div><div class="trainer-list" data-trainer-list><div class="skeleton"></div></div></section>`;
    const mine = $("#my-training");
    const list = $("[data-trainer-list]");

    function card(trainer) {
      let action = "";
      if (!user) action = '<a class="button primary" href="' + Gym.loginUrl("/trainers.html") + '">Log in to request</a>';
      else if (member && !account?.eligible) action = '<a class="button secondary" href="/membership.html">View memberships</a>';
      else if (member && requests().length) action = '<a class="button secondary" href="#my-training">View request</a>';
      else if (member && assignments().length) action = '<a class="button secondary" href="#my-training">View your trainer</a>';
      else if (member) action = `<button class="button ${trainer.availableSlots ? "primary" : "secondary"}" data-trainer="${trainer._id}" ${trainer.slots.length ? "" : "disabled"}>${trainer.availableSlots ? "Request trainer" : "View slots"}</button>`;
      const availability = status(trainer.availableSlots ? "available" : "unavailable", trainer.availableSlots ? "Available" : "No available slots");
      return `<article class="trainer-card" data-tone="training"><div class="trainer-identity">${trainerIdentity(trainer, availability)}</div>
        <details class="trainer-details"><summary>Trainer details</summary><p>${esc(trainer.bio)}</p>
          ${trainer.certifications?.length ? '<p>Certifications · ' + esc(trainer.certifications.join(", ")) + '</p>' : ""}</details>
        <div class="trainer-card-footer"><div><strong>${money(trainer.pricePaise)}</strong><p class="muted">per month</p></div>${action}</div></article>`;
    }

    function drawDirectory() {
      if (!directory) return;
      list.innerHTML = (directory.items.map(card).join("") || empty("No trainers are listed yet")) + pagination(directory, "trainer-page");
    }

    function paymentForm(row) {
      return `<article class="trainer-card training-payment" data-tone="training"><h2>${icon("check-circle")} Training request approved</h2>
        <p class="muted">Complete your payment to activate personal training.</p><div class="training-summary">
        <h3>${esc(row.trainerName)}</h3><p class="muted">${trainingTime(row.slotStart, true)} · ${account.durationDays} days</p>
        <strong class="semantic-text">${money(row.pricePaise)}</strong></div>
        <form class="stack" data-training-payment="${row._id}" data-price="${row.pricePaise}">
          <fieldset class="training-payment-methods"><legend>Payment method</legend>
            <label class="training-method">${icon("credit-card")}<span><strong>Pay online</strong><small>UPI, cards and net banking</small></span><input type="radio" name="method" value="online" checked></label>
            <label class="training-method">${icon("wallet")}<span><strong>Pay cash at gym</strong><small>${row.paymentMethod === "cashfree" ? "Online checkout is open" : "Requires owner confirmation"}</small></span><input type="radio" name="method" value="cash" ${row.paymentMethod === "cashfree" ? "disabled" : ""}></label>
          </fieldset><label class="check-field"><input type="checkbox" name="acceptTerms" required>
          <span>I understand that ${esc(account.terms.charAt(0).toLowerCase() + account.terms.slice(1))}</span></label>
          <div data-feedback class="form-feedback" role="alert" hidden></div>
          <button class="button primary training-pay" disabled>Pay ${money(row.pricePaise)}</button></form>
        <div class="trainer-card-footer"><small class="semantic-text" data-tone="warning">Reserved until ${date(row.reservedUntil, account.timezone)} · ${Gym.time(row.reservedUntil, account.timezone)}</small>
        ${row.paymentMethod === "cashfree" ? '<a class="text-link" href="/payment-success.html?order_id=' + esc(row.paymentOrderId) + '">Check payment status</a>' : cancelButton(row)}</div></article>`;
    }

    const cancelButton = (row) => `<button type="button" class="button secondary" data-cancel="${row._id}">Cancel request</button>`;

    function drawAccount() {
      if (!account) return;
      const now = new Date(account.serverNow);
      const active = assignments();
      const pending = requests();
      const history = account.items.filter((row) => !active.includes(row) && !pending.includes(row));
      mine.innerHTML = active.map((row) => {
        const days = Math.max(0, Math.ceil((new Date(row.expiresAt) - (row.status === "active" ? now : new Date(row.startsAt))) / 86400000));
        const progress = Math.min(100, 100 * days / account.durationDays);
        const renew = row.status === "active" && days <= 7 && account.eligible && active.length === 1 && !pending.length;
        return `<article class="trainer-card trainer-assignment" data-tone="training"><div class="panel-head"><h2>Your personal trainer</h2>${status(row.status)}</div>
          <div class="trainer-identity">${trainerIdentity(row)}</div><dl class="training-facts">
            <div><dt>${row.status === "active" ? "Remaining" : "Starts"}</dt><dd><strong>${row.status === "active" ? days + (days === 1 ? " day" : " days") : date(row.startsAt, account.timezone)}</strong></dd></div>
            <div><dt>Monthly fee</dt><dd><strong>${money(row.pricePaise)}</strong></dd></div>
            <div><dt>Training schedule</dt><dd>${trainingDays(row.workingDays)}</dd></div><div><dt>Time</dt><dd>${trainingTime(row.slotStart, true)}</dd></div></dl>
          <div class="progress" role="progressbar" aria-label="Training time remaining" aria-valuenow="${progress}"><span style="--progress:${progress}%"></span></div>
          <div class="trainer-card-footer"><span class="muted">Expires ${date(row.expiresAt, account.timezone)}</span><a class="text-link" href="/api/user/finance/receipts/${esc(row.paymentId)}">Invoice</a>
          ${renew ? '<button type="button" class="button secondary" data-renew="' + row._id + '">Request renewal</button>' : ""}</div></article>`;
      }).join("") + pending.map((row) => row.status === "approved" ? paymentForm(row) :
        `<article class="trainer-card"><div class="panel-head"><h2>${esc(row.trainerName)}</h2>${status(row.status)}</div>
          <p class="muted">${trainingDays(row.workingDays)} · ${trainingTime(row.slotStart, true)} · ${money(row.pricePaise)} / month</p>
          <div class="trainer-card-footer">${row.status === "cash-pending" ? '<span class="muted">Pay in full at the gym by ' + date(row.reservedUntil, account.timezone) + ' · ' + Gym.time(row.reservedUntil, account.timezone) + '</span>' : ""}
          ${row.status === "processing" ? '<a class="button secondary" href="/payment-success.html?order_id=' + esc(row.paymentOrderId) + '">Check payment status</a>' : cancelButton(row)}</div></article>`
      ).join("") + (history.length ? '<details class="panel"><summary>Training history</summary><ul class="activity-list">' + history.map((row) =>
        '<li><div><strong>' + esc(row.trainerName) + '</strong><small>' + date(row.createdAt, account.timezone) + '</small></div>' +
        status(row.status) + '</li>').join("") + '</ul></details>' : "");
    }

    async function refresh(next = page, force = false) {
      if (signal.aborted) return;
      if (request && !force) return;
      request?.abort();
      const controller = new AbortController();
      const current = AbortSignal.any([signal, controller.signal]);
      request = controller;
      page = next;
      state.page = page;
      try {
        const [data, personal] = await Promise.all([api("/trainers?page=" + page, { signal: current }),
          member ? api("/trainers/mine", { signal: current }) : null]);
        if (current.aborted) return;
        const days = personal?.items.filter((row) => row.status === "active").map((row) =>
          Math.ceil((new Date(row.expiresAt) - new Date(personal.serverNow)) / 86400000));
        const key = JSON.stringify({ items: personal?.items, eligible: personal?.eligible, days });
        const accountChanged = identity !== key;
        const changed = JSON.stringify(directory) !== JSON.stringify(data);
        account = personal;
        directory = data;
        identity = key;
        if (accountChanged || force) drawAccount();
        if (accountChanged || changed || force) drawDirectory();
      } catch (error) {
        if (!current.aborted) {
          directory = undefined;
          errorPanel(list, error, () => refresh(page, true));
        }
      } finally { if (request === controller) request = undefined; }
    }

    async function selectSlot(trainerId) {
      const modal = dialog("Select your training slot", '<div data-trainer-booking><div class="skeleton"></div></div>', "wide");
      const host = $("[data-trainer-booking]", modal);
      try {
        const trainer = await api("/trainers/" + trainerId + "/slots");
        host.innerHTML = `<div class="trainer-identity booking-identity" data-tone="training">${trainerIdentity(trainer, '<p class="booking-price"><strong>' + money(trainer.pricePaise) + '</strong> / month</p>')}</div>
          <form class="stack booking-form"><h3>Select your training slot</h3><p class="muted">${trainingDays(trainer.workingDays)} · One-hour sessions · ${esc(trainer.timezone)}</p>
          <div class="training-slots" role="group" aria-label="Training times">${trainer.slots.filter((slot) => slot.active || slot.status === "booked" || slot.status === "reserved").map((slot) =>
            `<button type="button" data-slot="${slot._id}" data-tone="${Gym.statusTone(slot.status)}" aria-pressed="false" ${slot.status !== "available" ? "disabled" : ""}>${trainingTime(slot.start)}
              <small>${({ available: "Available", reserved: "Reserved", booked: "Booked", disabled: "Unavailable" })[slot.status]}</small></button>`).join("") || '<p class="muted">No slots are configured.</p>'}</div>
          <dl class="training-summary booking-total"><div><dt>Selected slot</dt><dd data-selected>Choose a slot</dd></div><div><dt>Duration</dt><dd>${account.durationDays} days</dd></div>
          <div><dt>Total payable</dt><dd class="accent">${money(trainer.pricePaise)}</dd></div></dl>
          <div data-feedback class="form-feedback" role="alert" hidden></div>
          <button class="button primary training-pay" disabled>Request personal training</button></form>`;
        const form = $("form", host);
        const submit = $("button[type=submit], .training-pay", form);
        let chosen;
        form.addEventListener("click", (event) => {
          const button = event.target.closest("[data-slot]");
          if (!button) return;
          chosen = trainer.slots.find((slot) => slot._id === button.dataset.slot);
          for (const other of Gym.all("[data-slot]", form)) other.setAttribute("aria-pressed", String(other === button));
          $("[data-selected]", form).textContent = trainingTime(chosen.start, true);
          submit.disabled = false;
        });
        form.addEventListener("submit", async (event) => {
          event.preventDefault();
          feedback(form);
          try { await busy(submit, () => requestSlot(trainerId, chosen._id, modal)); }
          catch (error) { feedback(form, error.message); }
        });
      } catch (error) { if (!signal.aborted) host.innerHTML = empty("Unable to load training slots", error.message); }
    }

    async function requestSlot(trainerId, slotId, modal) {
      await api("/trainers/" + trainerId + "/request", { method: "POST", body: { slotId } });
      modal?.close();
      toast("Training request sent");
      await refresh(page, true);
      if (!signal.aborted) mine.scrollIntoView({ block: "nearest" });
    }

    main.addEventListener("change", (event) => {
      const form = event.target.closest("[data-training-payment]");
      if (!form) return;
      const submit = $(".training-pay", form);
      submit.disabled = !form.elements.acceptTerms.checked;
      submit.textContent = (form.elements.method.value === "cash" ? "Request cash payment · " : "Pay ") + money(Number(form.dataset.price));
    });
    main.addEventListener("submit", async (event) => {
      const form = event.target.closest("[data-training-payment]");
      if (!form) return;
      event.preventDefault();
      feedback(form);
      try {
        await busy(event.submitter, async () => {
          const body = { trainingId: form.dataset.trainingPayment, acceptTerms: form.elements.acceptTerms.checked };
          if (form.elements.method.value === "cash") {
            await api("/payment/cash", { method: "POST", body });
            await refresh(page, true);
          } else {
            const checkout = await loadCashfree();
            const order = await api("/payment/create-order", { method: "POST", body });
            signal.throwIfAborted();
            const result = await checkout({ mode: order.mode }).checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: "_self" });
            if (result?.error) throw new Error(result.error.message || "Cashfree could not open checkout");
          }
        });
      } catch (error) { if (!signal.aborted) feedback(form, error.message); }
    });
    main.addEventListener("click", async (event) => {
      const button = event.target.closest("button");
      if (!button) return;
      const { trainer, renew, cancel, action, number } = button.dataset;
      try {
        if (action === "trainer-page") await refresh(Number(number), true);
        if (trainer) await selectSlot(trainer);
        if (renew) {
          const row = assignments().find((item) => item._id === renew);
          if (row && await confirm("Request a training renewal?", "Your trainer and time slot stay the same. The owner will review your request.", "Request renewal")) {
            await busy(button, () => requestSlot(row.trainerId, row.slotId));
          }
        }
        if (cancel && await confirm("Cancel training request?", "Any reservation for this request will be released.", "Cancel request")) {
          await busy(button, () => api("/trainers/requests/" + cancel, { method: "DELETE" }));
          toast("Training request cancelled");
          await refresh(page, true);
        }
      } catch (error) { toast(error.message, "error"); }
    });
    onLive(["training", "membership", "finance", "gym"], () => refresh());
    if (member) {
      const timer = setInterval(() => refresh(), 60000);
      signal.addEventListener("abort", () => clearInterval(timer), { once: true });
    }
    await refresh();
  }
})();
