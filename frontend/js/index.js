const demoLines = {
  revenue: { line: "M0 82C24 79 46 65 72 66S116 74 144 68S190 39 215 44S264 57 287 51S333 25 358 29S404 26 430 12", labels: ["₹60k", "₹40k", "₹20k"], caption: "Membership revenue over the last 7 days" },
  attendance: { line: "M0 70C26 74 49 43 72 48S119 58 144 53S190 23 215 29S261 40 287 38S335 63 358 53S401 28 430 23", labels: ["60", "40", "20"], caption: "Member check-ins over the last 7 days" },
};

for (const button of Gym.all("[data-demo-tab]")) {
  button.addEventListener("click", () => {
    const chart = demoLines[button.dataset.demoTab];
    for (const tab of Gym.all("[data-demo-tab]")) tab.setAttribute("aria-pressed", String(tab === button));
    Gym.$("#demo-chart-caption").textContent = chart.caption;
    Gym.$("#demo-scale").innerHTML = chart.labels.map((label) => "<span>" + label + "</span>").join("");
    const line = Gym.$("#demo-line");
    line.setAttribute("d", chart.line);
    Gym.$("#demo-fill").setAttribute("d", chart.line + "L430 100H0Z");
    line.classList.remove("draw");
    if (!Gym.reduced.matches) requestAnimationFrame(() => requestAnimationFrame(() => line.classList.add("draw")));
  });
}

async function preview(target, endpoint, render, emptyMessage) {
  const host = Gym.$(target);
  try {
    const data = await Gym.api(endpoint + "?limit=3");
    host.innerHTML = data.items.map((item) => render(item)).join("") || Gym.empty(emptyMessage);
  } catch {
    host.innerHTML = Gym.empty("Catalogue temporarily unavailable", "Check back shortly.");
  }
}
preview("#landing-plans", "/membership", Gym.planCard, "No membership plans are published yet");
preview("#landing-trainers", "/trainers", Gym.trainerCard, "No trainers are listed yet");

const tourForm = Gym.$("[data-tour-form]");
tourForm?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const button = tourForm.querySelector("button");
  try {
    await Gym.busy(button, () => Gym.api("/tours", { method: "POST", body: Object.fromEntries(new FormData(tourForm)) }));
    tourForm.reset();
    Gym.feedback(tourForm, "");
    Gym.toast("Tour request sent. Your booking is pending approval.");
  } catch (error) {
    Gym.feedback(tourForm, error.message);
  }
});
