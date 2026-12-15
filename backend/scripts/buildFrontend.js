const fs = require("node:fs");
const path = require("node:path");
const modules = path.join(__dirname, "../node_modules");
const assets = path.join(__dirname, "../../frontend/assets");
const vendors = path.join(assets, "vendor");

fs.mkdirSync(vendors, { recursive: true });

const packages = [
  ["gsap/dist/gsap.min.js", "gsap.min.js"],
  ["gsap/dist/ScrollTrigger.min.js", "ScrollTrigger.min.js"],
  ["lenis/dist/lenis.min.js", "lenis.min.js"],
  ["chart.js/dist/chart.umd.min.js", "chart.min.js"],
];
const notices = [
  ["gsap/README.md", "gsap-README.md"],
  ["chart.js/LICENSE.md", "chart-LICENSE.md"],
  ["lenis/LICENSE", "lenis-LICENSE"],
  ["lucide-static/LICENSE", "lucide-static-LICENSE"],
];
for (const [source, target] of [...packages, ...notices]) {
  fs.copyFileSync(path.join(modules, source), path.join(vendors, target));
}

const icons = "activity arrow-down arrow-left arrow-right arrow-up-right badge-check banknote bell calendar calendar-check calendar-days chart-no-axes-combined check check-circle chevron-left chevron-right circle-help clock credit-card download dumbbell eye eye-off flame layout-dashboard log-out mail menu panel-left plus qr-code scan-line search settings ticket trophy user user-round users wallet x".split(" ");
const sprite = icons.map((name) => {
  const icon = fs.readFileSync(path.join(modules, "lucide-static/icons", name + ".svg"), "utf8");
  const art = icon.slice(icon.indexOf("<svg")).replace(/<svg[\s\S]*?>/, "").replace("</svg>", "");
  return '<symbol id="' + name + '" viewBox="0 0 24 24">' + art + "</symbol>";
}).join("");
fs.writeFileSync(path.join(assets, "icons.svg"), '<svg xmlns="http://www.w3.org/2000/svg">' + sprite + "</svg>");
