const { User } = require("../models");
const { fail } = require("../utils/validation");

const clients = new Set();
const topics = new Set(["attendance", "membership", "finance", "training", "notifications", "gym", "feedback", "support", "tours"]);
function send(client, frame) {
  if (client.res.destroyed || client.res.writableEnded) return;
  if (client.res.writableLength > 8192) client.res.destroy();
  else client.res.write(frame);
}

function publish(changed, userId, { global = false, owners = true } = {}) {
  const names = changed.filter((name) => topics.has(name));
  if (!names.length) return;
  const frame = "event: change\ndata: " + JSON.stringify(names) + "\n\n";
  for (const client of clients) {
    const allowed = client.owner ? owners : global || (userId != null && client.id === String(userId));
    if (allowed && client.expires > Date.now()) send(client, frame);
  }
}

function subscribe(req, res) {
  const id = String(req.user._id);
  if (clients.size >= 250 || [...clients].filter((client) => client.id === id).length >= 4) {
    res.set("Retry-After", "15");
    fail(429, "Too many live connections");
  }
  res.set({ "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform",
    "X-Accel-Buffering": "no" });
  res.flushHeaders();
  const client = { res, id, owner: req.user.role === "admin", expires: req.sessionExpiresAt };
  clients.add(client);
  send(client, "retry: 4000\n\n");
  let checking = false;
  const heartbeat = setInterval(async () => {
    if (checking) return;
    checking = true;
    try {
      const valid = client.expires > Date.now() && await User.exists({
        _id: id, active: { $ne: false }, role: req.user.role,
        sessionVersion: req.user.sessionVersion === 0 ? { $in: [0, null] } : req.user.sessionVersion,
      });
      if (valid) send(client, ": heartbeat\n\n");
      else res.end();
    } catch {
      res.end();
    } finally {
      checking = false;
    }
  }, 20000);
  const expiry = setTimeout(() => res.end(), Math.max(0, client.expires - Date.now()));
  res.once("close", () => {
    clearInterval(heartbeat);
    clearTimeout(expiry);
    clients.delete(client);
  });
}

module.exports = { publish, subscribe };
