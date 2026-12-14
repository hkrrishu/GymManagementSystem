const { CronJob } = require("cron");
const mongoose = require("mongoose");
const connect = require("../utils/dbConnection");
const { timezone } = require("../utils/config");
const { dayMs, dayAt } = require("../utils/dates");
const { Membership, User } = require("../models");
const { configured } = require("../services/emailService");
const { deliverOnce } = require("../services/notifications");

async function sendReminders() {
  if (!configured()) return 0;
  await connect();
  const now = new Date();
  const due = {
    expiresAt: { $gt: now, $lte: new Date(+now + 3 * dayMs) },
    startsAt: { $lte: now },
    revokedAt: null,
    reminderSentAt: null,
    $or: [{ reminderClaimUntil: null }, { reminderClaimUntil: { $lte: now } }],
  };
  const candidates = Membership.find(due).select("userId").cursor();
  let sent = 0;
  for await (const item of candidates) {
    const user = await User.findOne({ _id: item.userId, active: true });
    if (!user) continue;
    const claim = new Date(Date.now() + 10 * 60000);
    const record = await Membership.findOneAndUpdate({ ...due, _id: item._id }, { reminderClaimUntil: claim }, { returnDocument: "after" });
    if (!record) continue;
    if (await Membership.exists({ userId: user._id, startsAt: record.expiresAt, revokedAt: null })) {
      await Membership.updateOne({ _id: record._id }, { $unset: { reminderClaimUntil: 1 } });
      continue;
    }
    const delivered = await deliverOnce("reminder:" + record.id, "reminder", user, record);
    await Membership.updateOne({ _id: record._id, reminderClaimUntil: claim }, delivered
      ? { $set: { reminderSentAt: new Date() }, $unset: { reminderClaimUntil: 1 } }
      : { $unset: { reminderClaimUntil: 1 } });
    if (delivered) sent += 1;
  }
  const today = dayAt(now);
  const birthday = new RegExp("-" + today.slice(5) + "$");
  for await (const user of User.find({ active: true, role: "user", birthDate: birthday }).cursor()) {
    if (await deliverOnce("birthday:" + user.id + ":" + today.slice(0, 4), "birthday", user)) sent += 1;
  }
  return sent;
}

function startReminders() {
  return CronJob.from({
    cronTime: "0 */30 * * * *", timeZone: timezone, start: true, waitForCompletion: true,
    onTick: () => sendReminders().catch((error) => console.error("Reminder job:", error.message)),
  });
}

if (require.main === module) {
  sendReminders().then((count) => console.log("Reminders sent:", count)).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  }).finally(() => mongoose.disconnect());
}
module.exports = { startReminders, sendReminders };
