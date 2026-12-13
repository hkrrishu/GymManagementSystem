const app = require("../backend/app");

module.exports = function handler(req, res) {
  const url = new URL(req.url, "http://internal");
  const routedPath = url.searchParams.get("__gympulse_path");
  if (url.pathname === "/api" && routedPath && /^[\w-]+(?:\/[\w-]+)*\/?$/.test(routedPath)) {
    url.pathname = "/api/" + routedPath;
  }
  url.searchParams.delete("__gympulse_path");
  req.url = url.pathname + url.search;
  return app(req, res);
};
