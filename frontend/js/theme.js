try {
  document.documentElement.dataset.theme = localStorage.getItem("gympulse-theme") === "light" ? "light" : "dark";
} catch {
  document.documentElement.dataset.theme = "dark";
}
