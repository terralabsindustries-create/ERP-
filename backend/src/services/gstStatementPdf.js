const PDFDocument = require('pdfkit');
const PDFService = require('./PDFService');

/*
  The GST working papers (services/gstReports.js buildGstReport) as a PDF
  statement, alongside the Excel workbook: GSTR-3B summary, then each GSTR-1
  section, the HSN summaries, documents issued, the registers and validation
  messages, as ruled tables (A4 landscape). Same figures as the workbook.
*/
const LABELS = {
  gstin: 'GSTIN', receiverName: 'Receiver', invoiceNumber: 'Invoice', invoiceDate: 'Date', invoiceValue: 'Invoice value', placeOfSupply: 'POS',
  reverseCharge: 'RC', invoiceType: 'Type', rate: 'Rate %', taxable: 'Taxable', igst: 'IGST', cgst: 'CGST', sgst: 'SGST', supplyType: 'Supply',
  noteNumber: 'Note', noteDate: 'Date', noteType: 'C/D', originalInvoice: 'Invoice', noteValue: 'Note value', urType: 'UR type', hsn: 'HSN/SAC',
  description: 'Description', uqc: 'UQC', quantity: 'Qty', nature: 'Nature of document', from: 'From', to: 'To', total: 'Total', cancelled: 'Cancelled',
  net: 'Net issued', customerName: 'Customer', customerGstin: 'GSTIN', totalTax: 'Total tax', billNumber: 'Bill', supplierInvoiceNumber: 'Supplier inv.',
  billDate: 'Date', supplierName: 'Supplier', supplierGstin: 'GSTIN', reason: 'Reason', section: 'Section', code: 'Code', message: 'Message', ref: 'Ref'
};
const MONEY = new Set(['invoiceValue', 'taxable', 'igst', 'cgst', 'sgst', 'noteValue', 'totalTax', 'total']);
const IST_MS = 330 * 60000;
const fmt = (v, key) => {
  if (v === null || v === undefined || v === '') return '';
  if (/Date$/.test(key) || key === 'noteDate' || key === 'billDate') return new Date(new Date(v).getTime() + IST_MS).toISOString().slice(0, 10);
  if (MONEY.has(key) && typeof v === 'number') return v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (typeof v === 'boolean') return v ? 'Y' : 'N';
  return String(v);
};

function gstStatementPdf(report, sections, company) {
  const doc = new PDFDocument({ size: 'A4', layout: 'landscape', margin: 28, info: { Title: `GST statement ${report.period.label}` } });
  const F = PDFService.carbonFonts(doc);
  const L = 28;
  const W = doc.page.width - 56;
  const bottom = doc.page.height - 34;
  let y = 28;
  const ensure = (h) => { if (y + h > bottom) { doc.addPage(); y = 28; return true; } return false; };

  function table(heads, rows, { size = 7.5, widths } = {}) {
    const w = widths || heads.map(() => W / heads.length);
    const right = heads.map((h) => MONEY.has(h.key) || ['rate', 'quantity', 'total', 'cancelled', 'net'].includes(h.key));
    const draw = (cells, head) => {
      const h = Math.max(...cells.map((c, i) => doc.font(head ? F.bold : F.body).fontSize(size).heightOfString(String(c), { width: w[i] - 5 }))) + 5;
      if (ensure(h) && !head) draw(heads.map((x) => x.label), true);
      let x = L;
      cells.forEach((c, i) => {
        if (head) doc.rect(x, y, w[i], h).fill('#f4ede1');
        doc.rect(x, y, w[i], h).lineWidth(0.4).strokeColor('#9c8a6e').stroke();
        doc.font(head ? F.bold : F.body).fontSize(size).fillColor('#1f1a14').text(String(c), x + 2.5, y + 2.5, { width: w[i] - 5, align: right[i] && !head ? 'right' : 'left' });
        x += w[i];
      });
      y += h;
    };
    draw(heads.map((x) => x.label), true);
    if (!rows.length) {
      ensure(14);
      doc.font(F.body).fontSize(8).fillColor('#5b4b36').text('Nothing in this period.', L + 3, y + 3);
      y = doc.y + 3;
    }
    rows.forEach((r) => draw(r, false));
  }
  const heading = (t) => { ensure(34); y += 10; doc.font(F.display).fontSize(10.5).fillColor('#704a00').text(t, L, y); y = doc.y + 3; };

  doc.font(F.displayBold).fontSize(14).fillColor('#1f1a14').text(company?.name || 'GST statement', L, y);
  doc.font(F.display).fontSize(11).fillColor('#704a00').text(`GST statement — ${report.period.label}`, L, doc.y + 1);
  doc.font(F.body).fontSize(8).fillColor('#5b4b36').text(`Business GSTIN: ${report.business.gstin || 'not set'} · ${report.disclaimer}`, L, doc.y + 1, { width: W });
  y = doc.y + 4;

  heading('GSTR-3B summary');
  const g = report.gstr3b;
  const sumHeads = ['Table', 'Taxable', 'IGST', 'CGST', 'SGST/UTGST'].map((label, i) => ({ label, key: i ? 'taxable' : 'section' }));
  const m = (n) => fmt(Number(n) || 0, 'taxable');
  table(sumHeads, [
    ['3.1(a) Outward taxable supplies', m(g.outwardTaxable.taxable), m(g.outwardTaxable.igst), m(g.outwardTaxable.cgst), m(g.outwardTaxable.sgst)],
    ['3.1(c) Nil-rated / exempt', m(g.nilExempt.taxable), '', '', ''],
    ['4 Eligible ITC', '', m(g.eligibleItc.igst), m(g.eligibleItc.cgst), m(g.eligibleItc.sgst)]
  ], { size: 8.5, widths: [W * 0.36, W * 0.16, W * 0.16, W * 0.16, W * 0.16] });
  doc.font(F.body).fontSize(8).fillColor(report.reconciliation.balanced ? '#0f7350' : '#b42318')
    .text(report.reconciliation.balanced ? 'Sections reconcile with the sales and note registers.' : 'Sections do NOT reconcile — see Validation.', L, y + 4);
  y = doc.y + 2;

  for (const [key, sec] of Object.entries(sections)) {
    heading(sec.title);
    const heads = sec.cols.map((c) => ({ key: c, label: LABELS[c] || c }));
    const widths = key === 'warnings' ? [W * 0.15, W * 0.7, W * 0.15] : undefined;
    table(heads, sec.rows(report).map((row) => sec.cols.map((c) => fmt(row[c], c))), { widths });
  }
  return doc;
}

module.exports = { gstStatementPdf };
