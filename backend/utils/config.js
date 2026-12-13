const path = require("node:path");
require("dotenv").config({ path: path.join(__dirname, "../.env"), quiet: true });
const port = Number(process.env.PORT || 3000);
const appUrl = new URL(process.env.APP_URL || "http://localhost:" + port);
if (!["https:", "http:"].includes(appUrl.protocol) || appUrl.username || appUrl.password) {
  throw new Error("APP_URL must be an HTTP(S) URL without credentials");
}
const timezone = process.env.GYM_TIMEZONE || "Asia/Kolkata";
new Intl.DateTimeFormat("en", { timeZone: timezone });

module.exports = {
  port,
  appUrl: appUrl.origin,
  timezone,
  secureCookies: Boolean(process.env.VERCEL || appUrl.protocol === "https:"),
  jwtSecret() {
    const secret = process.env.JWT_SECRET;
    if (!secret || secret.length < 32 || secret.startsWith("REPLACE_WITH")) {
      throw Object.assign(new Error("Set a random JWT_SECRET of at least 32 characters"), { status: 503 });
    }
    return secret;
  },
};
