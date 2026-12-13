(() => {
  const { $, api, icon, esc, session, workspace, loginUrl, pageHead, empty, planCard, trainerCard, pagination,
    busy, toast, dialog, errorPanel } = Gym;
  const trainers = document.body.dataset.screen === "trainers";
  const path = trainers ? "/trainers.html" : "/membership.html";
  const main = $("#main");
  let user;
  let membership;
  let cashfreeScript;
  const requested = new Set();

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

  function action(item) {
    const label = trainers ? "Register interest" : "Choose plan";
    if (!user) return '<a class="button secondary" href="' + loginUrl(path) + '">Log in to ' + (trainers ? "register interest" : "join") + " " + icon("arrow-right") + "</a>";
    if (user.role !== "user") return "";
    if (trainers && requested.has(item._id)) return '<span class="status requested">' + icon("check") + " Interest recorded</span>";
    if (!trainers && ["active", "expiring"].includes(membership)) return '<a class="button secondary" href="/dashboard.html">View my membership ' + icon("arrow-right") + "</a>";
    return '<button type="button" class="button primary" data-item="' + item._id + '">' + label + " " + icon("arrow-right") + "</button>";
  }

  async function load(page) {
    const host = $("#catalogue");
    host.innerHTML = '<div class="skeleton catalog-skeleton" role="status" aria-label="Loading catalogue"></div>';
    try {
      const data = await api((trainers ? "/trainers" : "/membership") + "?limit=12&page=" + page);
      host.innerHTML = data.items.map((row) => (trainers ? trainerCard : planCard)(row, action(row), "h2")).join("") ||
        empty(trainers ? "No trainers are listed yet" : "No membership plans are published yet", "Check back for availability.");
      $("#catalogue-paging").innerHTML = pagination(data, "catalogue-page");
      window.GymMotion?.cards(host);
    } catch (error) { errorPanel(host, error); }
  }

  async function init() {
    try {
      user = await session();
      if (user?.role === "user") {
        workspace(user, path);
        const overview = await api("/user/dashboard");
        membership = overview.membershipStatus;
        for (const row of overview.trainings) if (row.status === "requested" && row.trainerId) requested.add(String(row.trainerId._id));
      }
      const title = trainers ? "Find your trainer" : "Find your membership";
      const description = trainers ? "Explore coaches by specialization and tell the gym who you’d like to train with." :
        "Browse active plans and see what each membership includes.";
      main.innerHTML = pageHead(title, description) +
        '<div id="catalogue" class="catalog-grid" aria-live="polite"></div><div id="catalogue-paging"></div>';
      main.addEventListener("click", async (event) => {
        const page = event.target.closest("[data-action=catalogue-page]");
        if (page) { await load(Number(page.dataset.number)); $("#catalogue").scrollIntoView({ block: "nearest" }); return; }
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
              const result = await checkout({ mode: order.mode }).checkout({ paymentSessionId: order.paymentSessionId, redirectTarget: "_self" });
              if (result?.error) throw new Error(result.error.message || "Cashfree could not open checkout");
            });
          }
        } catch (error) {
          if (error.status === 401) location.assign(loginUrl(path));
          else toast(error.message, "error");
        }
      });
      await load(1);
    } catch (error) { errorPanel(main, error); }
  }
  init();
})();
