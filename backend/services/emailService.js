const { appUrl, timezone } = require("../utils/config");
const { dayAt } = require("../utils/dates");

let client;
const templates = {
  welcome: { title: "Welcome to GymPulse", description: "Your member account is ready. Explore the available memberships and check in when you train.", button: "Explore memberships", path: "/membership.html" },
  activation: { title: "Your membership is active", description: "Your verified payment has activated your gym membership. You can now check in at the gym.", button: "View membership", path: "/dashboard.html" },
  payment: { title: "Payment confirmed", description: "GymPulse has verified your Cashfree payment. Your transaction details are below.", button: "View payment history", path: "/profile.html#payment-history" },
  reminder: { title: "Your membership ends soon", description: "Review your expiry date and the plans available at the gym.", button: "View account", path: "/dashboard.html" },
  renewal: { title: "Membership renewed", description: "Your confirmed renewal dates are below.", button: "View membership", path: "/dashboard.html" },
};

const escape = (value) => String(value ?? "").replace(/[&<>"']/g, (character) => ({
  "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
})[character]);

const money = (paise) => new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR" }).format(paise / 100);

function emailTemplate(type, user, membership, payment) {
  const template = templates[type];
  const fields = [];
  if (membership) fields.push(["Plan", membership.planName], ["Starts", dayAt(membership.startsAt)], ["Expires", dayAt(membership.expiresAt)], ["Timezone", timezone]);
  if (payment) fields.push(["Amount paid", money(payment.amountPaise)], ["Transaction", payment.transactionId]);
  const rows = fields.map(([label, value]) =>
    '<tr><td style="padding:10px 0;color:#496357;border-bottom:1px solid #dce8df">' + escape(label) +
    '</td><td align="right" style="padding:10px 0;border-bottom:1px solid #dce8df"><strong>' + escape(value) + "</strong></td></tr>").join("");
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"></head>
<body style="margin:0;background:#eaf1ec;font:16px Arial,sans-serif;color:#15261d">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background:#fff;border-radius:18px;overflow:hidden">
<tr><td style="padding:28px 32px;background:#101b15;color:#a1edc4;font-size:23px;font-weight:bold">GymPulse<span style="display:block;font-size:12px;font-weight:normal;margin-top:7px;color:#c1d9c9">Train. Track. Transform.</span></td></tr>
<tr><td style="padding:32px"><h1 style="margin:0 0 14px;font-size:30px;line-height:1.15">${template.title}</h1>
<p>Hello ${escape(user.name)},</p><p style="color:#496357;line-height:1.65">${template.description}</p>
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:20px 0">${rows}</table>
<a href="${escape(appUrl + template.path)}" style="display:inline-block;padding:13px 20px;background:#187749;color:#fff;text-decoration:none;border-radius:8px;font-weight:bold">${template.button}</a></td></tr>
</table></td></tr></table></body></html>`;
}

function configured() {
  return Boolean(process.env.BREVO_API_KEY && process.env.BREVO_SENDER_EMAIL);
}

async function notify(type, user, membership, payment) {
  if (!configured()) return false;
  try {
    if (!client) {
      const { BrevoClient } = require("@getbrevo/brevo");
      client = new BrevoClient({ apiKey: process.env.BREVO_API_KEY });
    }
    await client.transactionalEmails.sendTransacEmail({
      sender: { name: process.env.BREVO_SENDER_NAME || "GymPulse", email: process.env.BREVO_SENDER_EMAIL },
      to: [{ name: user.name, email: user.email }],
      subject: templates[type].title,
      htmlContent: emailTemplate(type, user, membership, payment),
    }, { timeoutInSeconds: 4, maxRetries: 0 });
    return true;
  } catch (error) {
    console.error("Brevo delivery:", type, error.statusCode || error.name);
    return false;
  }
}

module.exports = { notify, configured, emailTemplate };
