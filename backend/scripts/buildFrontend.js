const fs = require("node:fs");
const path = require("node:path");
const { spawnSync } = require("node:child_process");

const root = path.resolve(__dirname, "../..");
const dist = path.join(root, "dist");
const assets = path.join(dist, "assets");
const vendors = path.join(assets, "vendor");
fs.rmSync(dist, { recursive: true, force: true });
fs.cpSync(path.join(root, "frontend"), dist, { recursive: true });
fs.mkdirSync(vendors, { recursive: true });

const packages = [
  ["gsap/dist/gsap.min.js", "gsap.min.js"],
  ["gsap/dist/ScrollTrigger.min.js", "ScrollTrigger.min.js"],
  ["lenis/dist/lenis.min.js", "lenis.min.js"],
  ["chart.js/dist/chart.umd.min.js", "chart.min.js"],
  ["@fontsource-variable/inter/files/inter-latin-wght-normal.woff2", "inter.woff2"],
  ["@fontsource-variable/manrope/files/manrope-latin-wght-normal.woff2", "manrope.woff2"],
];
for (const [file, target] of packages) fs.copyFileSync(path.join(root, "node_modules", file), path.join(vendors, target));
for (const name of ["lucide-static", "@fontsource-variable/inter", "@fontsource-variable/manrope"]) {
  fs.copyFileSync(path.join(root, "node_modules", name, "LICENSE"), path.join(vendors, name.split("/").at(-1) + "-LICENSE"));
}

for (const [file, target] of [["gsap/README.md", "gsap-README.md"], ["chart.js/LICENSE.md", "chart-LICENSE.md"], ["lenis/LICENSE", "lenis-LICENSE"]]) {
  fs.copyFileSync(path.join(root, "node_modules", file), path.join(vendors, target));
}

const icons = "activity arrow-down arrow-left arrow-right arrow-up-right badge-check bell calendar calendar-check calendar-days chart-column chart-no-axes-combined check check-circle chevron-down chevron-left chevron-right circle-help clock credit-card dumbbell ellipsis eye eye-off layout-dashboard log-in log-out mail menu moon panel-left plus qr-code scan-line search settings shield-check sun ticket user user-round users wallet x".split(" ");
const sprite = icons.map((name) => {
  const icon = fs.readFileSync(path.join(root, "node_modules/lucide-static/icons", name + ".svg"), "utf8");
  const art = icon.slice(icon.indexOf("<svg")).replace(/<svg[\s\S]*?>/, "").replace("</svg>", "");
  return '<symbol id="' + name + '" viewBox="0 0 24 24">' + art + "</symbol>";
}).join("");
fs.writeFileSync(path.join(assets, "icons.svg"), '<svg xmlns="http://www.w3.org/2000/svg">' + sprite + "</svg>");

const result = spawnSync(path.join(root, "node_modules/.bin/tailwindcss"), [
  "-i", "frontend/css/tailwind.css", "-o", "dist/css/utilities.css", "--minify",
], { cwd: root, stdio: "inherit" });
if (result.status !== 0) process.exit(result.status || 1);
