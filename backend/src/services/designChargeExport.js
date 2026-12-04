const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const Invoice = require('../models/Invoice');
const PDFService = require('./PDFService');

/*
  Design charges invoiced in a month (or a whole year), bill by bill, as Excel,
  CSV or PDF (GET /api/reports/design-charges/export). The same invoices as the
  Reports page's design-charge table (routes/reports.js invoiceDesignScope:
  issued, not cancelled/refunded, the caller's invoice visibility), by invoice
  date in India time. Amounts are before GST; the GST and total come alongside.
*/
const IST_MS = 330 * 60000;
const r2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

function rangeOf(year, month) {
  const start = new Date(Date.UTC(year, month ? month - 1 : 0, 1) - IST_MS);
  const end = new Date(Date.UTC(month ? year : year + 1, month ? month : 0, 1) - IST_MS);
  return { start, end, label: month ? `${MONTHS[month - 1]} ${year}` : String(year) };
}

const isLegacyDesignLine = (i) => ['design charge', 'design charges'].includes(String(i.itemName || '').trim().toLowerCase());

async function designChargeRows(scope, { year, month }) {
  const { start, end, label } = rangeOf(year, month);
  const invoices = await Invoice.find({ ...scope, invoiceDate: { $gte: start, $lt: end } })
    .select('invoiceNumber invoiceDate customerName jobTitle jobId designCharge designChargeGstRate designChargeGstAmount designChargeSacCode items.itemName items.totalAmount items.gstAmount items.gstRate userId')
    .populate('userId', 'fullName')
    .populate({ path: 'jobId', select: 'createdBy', populate: { path: 'createdBy', select: 'fullName' } })
    .sort({ invoiceDate: 1, invoiceNumber: 1 })
    .lean();
  const rows = [];
  for (const inv of invoices) {
    const legacy = (inv.items || []).filter(isLegacyDesignLine);
    const amount = r2((inv.designCharge || 0) + legacy.reduce((s, i) => s + (i.totalAmount || 0), 0));
    if (amount <= 0) continue;
    const gst = r2((inv.designChargeGstAmount || 0) + legacy.reduce((s, i) => s + (i.gstAmount || 0), 0));
    rows.push({
      invoiceNumber: inv.invoiceNumber,
      date: new Date(new Date(inv.invoiceDate).getTime() + IST_MS).toISOString().slice(0, 10),
      customer: inv.customerName || '',
      job: inv.jobTitle || '',
      jobBy: inv.jobId?.createdBy?.fullName || '',
      raisedBy: inv.userId?.fullName || '',
      sac: inv.designChargeSacCode || '',
      gstRate: inv.designCharge > 0 ? inv.designChargeGstRate || 0 : legacy[0]?.gstRate || 0,
      amount,
      gst,
      total: r2(amount + gst)
    });
  }
  const totals = rows.reduce((t, r) => ({ amount: r2(t.amount + r.amount), gst: r2(t.gst + r.gst), total: r2(t.total + r.total), count: t.count + 1 }), { amount: 0, gst: 0, total: 0, count: 0 });
  // Month by month when the whole year is asked for.
  const byMonth = month ? [] : MONTHS.map((m, i) => {
    const key = `${year}-${String(i + 1).padStart(2, '0')}`;
    const list = rows.filter((r) => r.date.startsWith(key));
    return { month: `${m.slice(0, 3)} ${year}`, count: list.length, amount: r2(list.reduce((s, r) => s + r.amount, 0)), gst: r2(list.reduce((s, r) => s + r.gst, 0)) };
  });
  return { label, rows, totals, byMonth };
}

const HEAD = ['Invoice', 'Date', 'Customer', 'Job ticket', 'Job by', 'Bill raised by', 'SAC', 'GST %', 'Design charge (before GST)', 'GST', 'Total'];
const cellsOf = (r) => [r.invoiceNumber, r.date, r.customer, r.job, r.jobBy, r.raisedBy, r.sac, r.gstRate, r.amount, r.gst, r.total];

async function writeXlsx(res, data, fileBase) {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet('Design charges');
  ws.addRow([`Design charges — ${data.label}`]).font = { bold: true, size: 13 };
  ws.addRow(['Issued invoices by invoice date (India time). Amounts before GST unless marked.']);
  ws.addRow([]);
  ws.addRow(HEAD).font = { bold: true };
  data.rows.forEach((r) => ws.addRow(cellsOf(r)));
  ws.addRow(['Total', '', `${data.totals.count} bills`, '', '', '', '', '', data.totals.amount, data.totals.gst, data.totals.total]).font = { bold: true };
  ws.columns.forEach((c, i) => { c.width = [16, 12, 26, 26, 16, 16, 9, 7, 16, 12, 12][i]; if (i >= 8) c.numFmt = '#,##,##0.00'; });
  if (data.byMonth.length) {
    const ms = wb.addWorksheet('By month');
    ms.addRow(['Month', 'Bills', 'Design charge (before GST)', 'GST']).font = { bold: true };
    data.byMonth.forEach((m) => ms.addRow([m.month, m.count, m.amount, m.gst]));
    ms.columns.forEach((c, i) => { c.width = [12, 8, 24, 12][i]; if (i >= 2) c.numFmt = '#,##,##0.00'; });
  }
  res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.xlsx"`);
  await wb.xlsx.write(res);
  res.end();
}

function writeCsv(res, data, fileBase) {
  const cell = (v) => { const s = String(v ?? ''); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const lines = [HEAD, ...data.rows.map(cellsOf), [], ['Total', '', `${data.totals.count} bills`, '', '', '', '', '', data.totals.amount.toFixed(2), data.totals.gst.toFixed(2), data.totals.total.toFixed(2)]];
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.csv"`);
  res.send(`﻿${lines.map((l) => l.map(cell).join(',')).join('\n')}`);
}

function writePdf(res, data, fileBase, company) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 32 });
  const F = PDFService.carbonFonts(doc);
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `attachment; filename="${fileBase}.pdf"`);
  doc.pipe(res);
  const L = 32;
  const W = doc.page.width - 64;
  const money = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  doc.font(F.displayBold).fontSize(14).fillColor('#1f1a14').text(company?.name || '', L, 32);
  doc.font(F.display).fontSize(12).fillColor('#704a00').text(`Design charges — ${data.label}`, L, doc.y + 2);
  doc.font(F.body).fontSize(8).fillColor('#5b4b36').text('Issued invoices by invoice date (India time). Design charge before GST; GST and total alongside.', L, doc.y + 1);
  let y = doc.y + 8;
  const cols = [[0.11, 'Invoice'], [0.07, 'Date'], [0.16, 'Customer'], [0.17, 'Job ticket'], [0.1, 'Job by'], [0.06, 'SAC'], [0.05, 'GST %'], [0.1, 'Before GST'], [0.08, 'GST'], [0.1, 'Total']].map(([w, h]) => ({ w: w * W, h }));
  const row = (cells, bold, fill) => {
    const h = Math.max(...cells.map((c, i) => doc.font(bold ? F.bold : F.body).fontSize(8).heightOfString(String(c ?? ''), { width: cols[i].w - 6 }))) + 6;
    if (y + h > doc.page.height - 40) { doc.addPage(); y = 32; }
    let x = L;
    cells.forEach((c, i) => {
      if (fill) doc.rect(x, y, cols[i].w, h).fill('#f4ede1');
      doc.rect(x, y, cols[i].w, h).lineWidth(0.5).strokeColor('#9c8a6e').stroke();
      doc.font(bold ? F.bold : F.body).fontSize(8).fillColor('#1f1a14').text(String(c ?? ''), x + 3, y + 3, { width: cols[i].w - 6, align: i >= 6 ? 'right' : 'left' });
      x += cols[i].w;
    });
    y += h;
  };
  row(cols.map((c) => c.h), true, true);
  data.rows.forEach((r) => row([r.invoiceNumber, r.date, r.customer, r.job, r.jobBy, r.sac, `${r.gstRate}%`, money(r.amount), money(r.gst), money(r.total)]));
  row(['Total', '', `${data.totals.count} bills`, '', '', '', '', money(data.totals.amount), money(data.totals.gst), money(data.totals.total)], true, true);
  if (!data.rows.length) { doc.font(F.body).fontSize(9).fillColor('#5b4b36').text('No design charges were invoiced in this period.', L, y + 6); }
  doc.end();
}

module.exports = { designChargeRows, writeXlsx, writeCsv, writePdf, rangeOf };
