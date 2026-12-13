(() => {
  const { $, api, date, money, esc, icon, busy, protect, workspace, loginUrl, errorPanel } = Gym;
  const main = $("#main");
  const order = new URLSearchParams(location.search).get("order_id");

  function render(result) {
    const paid = result?.status === "paid" && result.membership;
    const headings = { paid: "Membership activated", pending: "Payment pending", failed: "Payment failed", cancelled: "Checkout cancelled" };
    const copy = paid ? "Cashfree verified your payment and your membership is ready." :
      result?.checkoutOpen ? "Check the latest payment status or return to memberships to resume your checkout." :
        "This checkout has closed. Browse memberships to start a new order.";
    main.innerHTML = `<section class="panel checkin-wrap"><span class="success-mark">${icon(paid ? "check" : "credit-card")}</span>
      <h1>${headings[result?.status] || "Check payment status"}</h1>
      <p role="status">${paid || result ? copy : "Ask Cashfree for the current status of this order."}</p>
      ${result ? `<dl class="detail-grid"><div><dt>Plan</dt><dd>${esc(result.planName)}</dd></div><div><dt>Amount</dt><dd>${money(result.amountPaise)}</dd></div>
      ${paid ? "<div><dt>Expires</dt><dd>" + date(result.membership.expiresAt, result.timezone) + "</dd></div>" : ""}</dl>` : ""}
      ${paid ? '<a class="button primary" href="/dashboard.html">Go to dashboard ' + icon("arrow-right") + "</a>" :
        '<button type="button" class="button primary" data-verify>Check status ' + icon("activity") + '</button> <a class="button secondary" href="/membership.html">Memberships</a>'}
      <div id="payment-error" class="notice mt-3" role="alert" hidden></div></section>`;
    $("[data-verify]")?.addEventListener("click", (event) => verify(event.currentTarget));
  }

  async function verify(button) {
    try {
      const result = await busy(button, () => api("/payment/status/" + encodeURIComponent(order), { method: "POST" }));
      render(result);
    } catch (error) {
      if (error.status === 401) { location.replace(loginUrl()); return; }
      const box = $("#payment-error");
      box.textContent = error.message;
      box.hidden = false;
    }
  }

  async function init() {
    try {
      const user = await protect("user");
      if (!user) return;
      workspace(user, "/membership.html");
      if (!order || !/^[\w-]{1,64}$/.test(order)) {
        main.innerHTML = '<section class="panel checkin-wrap"><h1>No order selected</h1><p>Choose a payment from your history.</p><a class="button primary" href="/profile.html#payment-history">Payment history</a></section>';
        return;
      }
      render();
      await verify($("[data-verify]"));
    } catch (error) { errorPanel(main, error); }
  }
  init();
})();
