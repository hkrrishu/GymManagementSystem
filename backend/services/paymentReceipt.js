const PDFDocument = require("pdfkit");
const { dayAt } = require("../utils/dates");

function filenamePart(value, fallback) {
  return String(value ?? "").normalize("NFKD").replace(/\p{M}/gu, "")
    .replace(/[^a-z0-9]+/gi, "-").slice(0, 64).replace(/^-+|-+$/g, "") || fallback;
}

function filename(reference, memberName, date) {
  return ["GymPulse_Invoice", filenamePart(reference, "Payment"),
    filenamePart(memberName, "Member"), dayAt(date)].join("_") + ".pdf";
}

function render(output, entry, membership, memberName, reference) {
  const number = "GP-" + entry._id;
  const amounts = new Intl.NumberFormat("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const money = (value) => "INR " + amounts.format(value / 100);
  const doc = new PDFDocument({
    size: "A4", margin: 44, info: { Title: "GymPulse Payment Receipt " + number, Author: "GymPulse" },
  });
  doc.pipe(output);
  const { width, height } = doc.page;
  const left = 44;
  const content = width - left * 2;
  const green = "#1fce7e";
  const background = "#080b0a";
  const muted = "#a9aca9";
  const ink = "#eaebe9";
  const line = "#292d2a";
  const options = { width: content, lineGap: 3 };
  let y;

  function header() {
    doc.rect(0, 0, width, height).fill(background);
    doc.rect(0, 0, width, 5).fill(green);
    // Reproduce the geometry and colors in frontend/assets/logo.svg.
    doc.roundedRect(left, 40, 44, 44, 12).fill(green);
    doc.save().translate(left, 40).lineWidth(2.65).lineCap("round").lineJoin("round")
      .path("M8 23h7l4-9 5.5 16 4.3-9H36").stroke(background).restore();
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(24).text("GymPulse", left + 58, 49);
    doc.fillColor(muted).font("Helvetica").fontSize(10).text("TRAIN. TRACK. TRANSFORM.", left + 59, 75);
    doc.fillColor(ink).font("Helvetica-Bold").fontSize(29).text("Payment receipt", left, 119, options);
    doc.fillColor(green).fontSize(11).text("PAYMENT CONFIRMED", left, 160, options);
    doc.moveTo(left, height - 78).lineTo(width - left, height - 78).strokeColor(line).stroke();
    doc.fillColor(muted).font("Helvetica").fontSize(9)
      .text("GymPulse  /  Payment records", left, height - 64, { width: content, lineBreak: false });
    y = 192;
  }

  function detail(label, value) {
    const text = String(value);
    doc.font("Helvetica").fontSize(11);
    const textHeight = doc.heightOfString(text, options);
    if (y + textHeight + 29 > height - 88) {
      doc.addPage();
      header();
    }
    doc.font("Helvetica-Bold").fontSize(9).fillColor(muted).text(label, left, y, options);
    doc.font("Helvetica").fontSize(11).fillColor(ink).text(text, left, y + 14, options);
    y += textHeight + 25;
  }

  header();
  doc.roundedRect(left, y, content, 68, 12).fill("#0e1f18");
  const totals = [
    ["AMOUNT RECEIVED", money(entry.amountPaise)],
    ["ORIGINAL PRICE", money(membership.pricePaise)],
  ];
  totals.forEach(([label, value], index) => {
    const column = content / totals.length;
    const x = left + index * column + 14;
    doc.font("Helvetica-Bold").fontSize(8).fillColor(muted).text(label, x, y + 15, { width: column - 28 });
    doc.fontSize(16).fillColor(index === 0 ? green : ink).text(value, x, y + 33, { width: column - 28 });
  });
  y += 91;
  function section(title) {
    doc.font("Helvetica-Bold").fontSize(10).fillColor(green).text(title, left, y, options);
    y += 20;
  }

  section("MEMBER DETAILS");
  detail("Receipt number", number);
  detail("Member", memberName);
  detail("Member ID", entry.userId);
  section(entry.trainingId ? "PERSONAL TRAINING DETAILS" : "MEMBERSHIP DETAILS");
  detail(entry.trainingId ? "Trainer" : "Plan", entry.trainingId ? membership.trainerName : membership.planName);
  detail("Validity (UTC)", membership.startsAt.toISOString() + " to " + membership.expiresAt.toISOString());
  section("PAYMENT DETAILS");
  detail("Payment date (UTC)", entry.date.toISOString());
  detail("Payment method", entry.method === "cash" ? "Cash" : "Cashfree");
  detail("Payment reference", reference);
  doc.end();
}

module.exports = { filename, render };
