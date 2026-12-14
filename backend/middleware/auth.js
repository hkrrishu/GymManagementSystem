const jwt = require("jsonwebtoken");
const User = require("../models/user");
const { jwtSecret, secureCookies } = require("../utils/config");
const { fail } = require("../utils/validation");
const sessionCookie = "gympulse_session";
const cookieOptions = { httpOnly: true, sameSite: "lax", secure: secureCookies, path: "/" };

async function authenticate(req, res, next) {
  const token = req.headers.cookie?.split(/;\s*/).find((item) => item.startsWith(sessionCookie + "="))?.slice(sessionCookie.length + 1);
  if (!token) fail(401, "Please log in");
  const secret = jwtSecret();
  let decoded;
  try {
    decoded = jwt.verify(token, secret, { algorithms: ["HS256"], issuer: "gympulse" });
  } catch {
    fail(401, "Your session has expired. Please log in.");
  }
  const user = await User.findById(decoded.userId).select("+sessionVersion +photoKey");
  if (!user?.active || user.sessionVersion !== decoded.version) fail(401, "Your session is no longer available");
  req.user = user;
  req.sessionExpiresAt = decoded.exp * 1000;
  next();
}

function startSession(res, user) {
  const token = jwt.sign({ userId: user.id, version: user.sessionVersion }, jwtSecret(), {
    algorithm: "HS256", issuer: "gympulse", expiresIn: "1d",
  });
  res.cookie(sessionCookie, token, { ...cookieOptions, maxAge: 86400000 });
}

function clearSession(res) {
  res.clearCookie(sessionCookie, cookieOptions);
}

module.exports = Object.assign(authenticate, { startSession, clearSession });
