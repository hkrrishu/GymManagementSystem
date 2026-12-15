Gym.pages.payment = async function paymentSection({ $, api, content: main, route, signal }) {
  const { date, money, esc, icon, busy } = Gym;
  const order = route.url.searchParams.get("order_id");

  function render(result) {
    const period = result?.training || result?.membership;
    const training = Boolean(result?.trainingId);
    const paid = result?.status === "paid" && period;
    const upcoming = paid && new Date(period.startsAt) > new Date(result.serverNow);
    const headings = { paid: upcoming ? "Renewal scheduled" : training ? "Personal training activated" : "Membership activated", pending: "Payment pending", failed: "Payment failed", cancelled: "Checkout cancelled" };
    const copy = upcoming ? "Cashfree verified your payment. Your renewed period starts after the current period ends." : paid ? "Cashfree verified your payment." :
      result?.checkoutOpen ? "Check the latest payment status or return to your selection to resume checkout." : "This checkout has closed.";
    const href = training ? "/trainers.html#my-training" : paid ? "/dashboard.html" : "/membership.html";
    const label = training ? "Personal training" : paid ? "Go to dashboard" : "Memberships";
    main.innerHTML = `<section class="panel checkin-wrap" data-tone="${result ? Gym.statusTone(result.status) : "info"}"><span class="success-mark">${icon(paid ? "check" : "credit-card")}</span>
      <h1>${headings[result?.status] || "Check payment status"}</h1>
      <p role="status">${paid || result ? copy : "Ask Cashfree for the current status of this order."}</p>
      ${result ? `<dl class="detail-grid"><div><dt>Plan</dt><dd>${esc(result.planName)}</dd></div><div><dt>Amount</dt><dd>${money(result.amountPaise)}</dd></div>
      ${paid ? "<div><dt>Expires</dt><dd>" + date(period.expiresAt, result.timezone) + "</dd></div>" : ""}</dl>` : ""}
      ${paid ? '<a class="button primary" href="' + href + '">' + label + ' ' + icon("arrow-right") + '</a> <a class="button secondary" href="/api/user/finance/receipts/' + esc(result._id) + '">Download invoice</a>' :
        '<button type="button" class="button primary" data-verify>Check status ' + icon("activity") + '</button> <a class="button secondary" href="' + href + '">' + label + '</a>'}
      <div id="payment-error" class="notice error mt-3" role="alert" hidden></div></section>`;
    $("[data-verify]")?.addEventListener("click", (event) => verify(event.currentTarget));
  }

  async function verify(button) {
    try {
      const result = await busy(button, () => api("/payment/status/" + encodeURIComponent(order), { method: "POST" }));
      render(result);
    } catch (error) {
      if (signal.aborted || error.status === 401) return;
      const box = $("#payment-error");
      box.textContent = error.message;
      box.hidden = false;
    }
  }

  if (!order || !/^[\w-]{1,64}$/.test(order)) {
    main.innerHTML = '<section class="panel checkin-wrap"><h1>No order selected</h1><p>Choose a payment from your history.</p><a class="button primary" href="/profile.html#payment-history">Payment history</a></section>';
    return;
  }
  render();
  await verify($("[data-verify]"));
};
