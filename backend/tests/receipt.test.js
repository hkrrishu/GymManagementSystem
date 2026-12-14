const { test } = require("node:test");
const assert = require("node:assert/strict");
const { PassThrough } = require("node:stream");
const { filename, render } = require("../services/paymentReceipt");
const { dayAt } = require("../utils/dates");

test("receipt keeps a safe filename and generates a PDF with long snapshot values", async () => {
  const date = new Date("2026-02-14T19:00:00Z");
  assert.equal(filename("../abc:123", "Zoë/Mehta", date), "GymPulse_Invoice_abc-123_Zoe-Mehta_" + dayAt(date) + ".pdf");
  const output = new PassThrough();
  render(output, { _id: "sample", userId: "member", date, amountPaise: 100000, balanceAfter: 50000, method: "cash" },
    { planName: "W".repeat(80), startsAt: date, expiresAt: date, pricePaise: 150000 }, "W".repeat(80), "R".repeat(160));
  const chunks = [];
  for await (const chunk of output) chunks.push(chunk);
  const pdf = Buffer.concat(chunks).toString("latin1");
  assert.match(pdf, /^%PDF-/);
  assert.match(pdf, /\/Type \/Page\b/);
  assert.match(pdf, /%%EOF/);
});
