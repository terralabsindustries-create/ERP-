const PDFDocument = require('pdfkit');
const PDFService = require('./PDFService');
const { sizeLabel, areaLabel, round2 } = require('../utils/billing');

/*
  A printable job ticket: one compact, ruled table layout for the shop floor
  (GET /api/jobs/:id/pdf). Header, job details, print specification, items
  (with notes, sizes in the unit they were entered in, and — unless hidden —
  rates and amounts), design charge, instructions and a sign-off row for
  design, print, QC and dispatch.
*/
const STAGES = {
  inquiry: 'Enquiry', quotation_sent: 'Quote sent', quotation_approved: 'Order confirmed', design_in_progress: 'Design / pre-press',
  design_approved: 'Proof approved', production_ready: 'Plates / make-ready', ready_for_print: 'On press', quality_check: 'Finishing & QC',
  completed: 'Ready to dispatch', delivered: 'Delivered', cancelled: 'Cancelled'
};
const PRIORITY = { low: 'Low', medium: 'Medium', high: 'High', urgent: 'Urgent' };
const COLOURS = { color: 'Colour (CMYK)', black_white: 'Black & white' };
const money = (n) => (Number(n) || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' }) : '—');
const jobNo = (job) => job.orderNumber || `JOB-${String(job._id).slice(-6).toUpperCase()}`;

function jobTicketPdf(job, company, { showPrices = true } = {}) {
  const doc = new PDFDocument({ size: 'A4', margin: 32, info: { Title: `Job ticket ${jobNo(job)}` } });
  const F = PDFService.carbonFonts(doc);
  const L = 32;
  const W = doc.page.width - 64;
  const bottom = doc.page.height - 40;
  const ink = '#1f1a14';
  const muted = '#5b4b36';
  const line = '#9c8a6e';
  const shade = '#f4ede1';
  let y = 32;

  const ensure = (h) => {
    if (y + h > bottom) {
      doc.addPage();
      y = 32;
      return true;
    }
    return false;
  };
  const textH = (t, w, size, font) => doc.font(font).fontSize(size).heightOfString(String(t ?? ''), { width: w });

  /**
   * A ruled grid. cols: [{ w (fraction or points), head, align }]; rows: arrays of
   * cells, a cell being text or { text, sub }. Heading repeats on a new page.
   */
  function grid(cols, rows, { head = true, size = 9, labelCols = [] } = {}) {
    // w > 1: points; 0 < w <= 1: share of the width; none: split what is left.
    const widths = cols.map((c) => (c.w > 1 ? c.w : c.w ? c.w * W : 0));
    const flex = cols.filter((c) => !c.w).length;
    const left = W - widths.reduce((s, w) => s + w, 0);
    cols.forEach((c, i) => { if (!c.w) widths[i] = left / flex; });
    const pad = 4;
    const drawRow = (cells, { isHead = false } = {}) => {
      const hs = cells.map((cell, i) => {
        const c = typeof cell === 'object' && cell !== null ? cell : { text: cell };
        const w = widths[i] - pad * 2;
        const bold = isHead || labelCols.includes(i);
        return textH(c.text || ' ', w, size, bold ? F.bold : F.body) + (c.sub ? textH(c.sub, w, size - 1.5, F.body) + 1 : 0);
      });
      const h = Math.max(...hs) + pad * 2;
      if (ensure(h) && head && !isHead) drawRow(cols.map((c) => c.head || ''), { isHead: true });
      let x = L;
      cells.forEach((cell, i) => {
        const c = typeof cell === 'object' && cell !== null ? cell : { text: cell };
        const w = widths[i];
        if (isHead || labelCols.includes(i)) doc.rect(x, y, w, h).fill(shade);
        doc.rect(x, y, w, h).lineWidth(0.6).strokeColor(line).stroke();
        const bold = isHead || labelCols.includes(i);
        doc.font(bold ? F.bold : F.body).fontSize(size).fillColor(ink)
          .text(String(c.text ?? ''), x + pad, y + pad, { width: w - pad * 2, align: cols[i].align || 'left' });
        if (c.sub) doc.font(F.body).fontSize(size - 1.5).fillColor(muted).text(String(c.sub), x + pad, doc.y + 1, { width: w - pad * 2, align: cols[i].align || 'left' });
        x += w;
      });
      y += h;
    };
    if (head) drawRow(cols.map((c) => c.head || ''), { isHead: true });
    rows.forEach((r) => drawRow(r));
  }
  const heading = (t) => {
    ensure(30);
    y += 8;
    doc.font(F.display).fontSize(10.5).fillColor(ink).text(t.toUpperCase(), L, y, { characterSpacing: 0.6 });
    y = doc.y + 3;
  };

  // ---- Header
  doc.font(F.displayBold).fontSize(15).fillColor(ink).text(company?.name || 'Job ticket', L, y, { width: W * 0.62 });
  const sub = [company?.address, company?.phone && `Ph ${company.phone}`, company?.gstNumber && `GSTIN ${company.gstNumber}`].filter(Boolean).join(' · ');
  if (sub) doc.font(F.body).fontSize(8).fillColor(muted).text(sub, L, doc.y + 1, { width: W * 0.62 });
  doc.font(F.displayBold).fontSize(18).fillColor('#704a00').text('JOB TICKET', L, 32, { width: W, align: 'right' });
  doc.font(F.mono).fontSize(10).fillColor(ink).text(jobNo(job), L, doc.y + 2, { width: W, align: 'right' });
  y = Math.max(doc.y, 70) + 8;

  // ---- Details: label/value pairs, four to a row
  const customer = job.customerId && typeof job.customerId === 'object' ? job.customerId : {};
  const pairs = [
    ['Customer', job.customerName || customer.name || '—'], ['Phone', customer.phone || job.customerPhone || '—'],
    ['Job date', day(job.createdAt)], ['Due', day(job.dueDate)],
    ['Job title', job.title || '—'], ['Stage', STAGES[job.status] || job.status || '—'],
    ['Priority', PRIORITY[job.priority] || job.priority || '—'], ['Handler', job.assignedTo?.handlerName || '—'],
    ['Created by', job.createdBy?.fullName || '—'], ['Billing', job.billingHold?.active ? 'NOT BILLED – do not invoice' : '—']
  ];
  const detailRows = [];
  for (let i = 0; i < pairs.length; i += 2) detailRows.push([pairs[i][0], pairs[i][1], pairs[i + 1]?.[0] || '', pairs[i + 1]?.[1] || '']);
  grid([{ w: 0.13 }, { w: 0.37 }, { w: 0.13 }, {}], detailRows, { head: false, labelCols: [0, 2] });

  // ---- Print specification
  const ps = job.printSpecs || {};
  // A sales order with several lines keeps each line's specs apart in
  // printSpecs.lines (routes/salesOrders.js); the summary row then has no
  // single size, so the per-line table below carries them.
  const specLines = Array.isArray(ps.lines) && ps.lines.length > 1 ? ps.lines : [];
  const specs = [
    ps.quantity ? Number(ps.quantity).toLocaleString('en-IN') : '—',
    ps.printSize || (specLines.length ? 'Per line, below' : '—'),
    ps.paperType || '—',
    ps.sheets ? Number(ps.sheets).toLocaleString('en-IN') : '—',
    COLOURS[ps.colorType] || ps.colorType || '—',
    ps.lamination && ps.lamination !== 'none' ? ps.lamination : '—',
    ps.binding || ps.bindingType || '—'
  ];
  heading('Print specification');
  grid([{ head: 'Quantity', w: 0.11 }, { head: 'Finished size', w: 0.16 }, { head: 'Paper / stock' }, { head: 'Sheets', w: 0.09 }, { head: 'Colours', w: 0.14 }, { head: 'Lamination', w: 0.12 }, { head: 'Binding', w: 0.12 }], [specs]);
  // Production details the job already holds (sales orders capture them);
  // printed only when at least one is filled in, so other tickets are unchanged.
  const more = [
    ps.gsm ? `${ps.gsm} gsm` : '', ps.printMethod || '', ps.finishing || '', ps.imposition || '', ps.artworkRef || ''
  ];
  if (more.some(Boolean)) {
    grid([{ head: 'GSM', w: 0.11 }, { head: 'Printing method', w: 0.2 }, { head: 'Finishing' }, { head: 'Imposition', w: 0.18 }, { head: 'Artwork ref', w: 0.18 }],
      [more.map((v) => v || '—')]);
  }
  if (specLines.length) {
    const parts = (...v) => v.filter((x) => x && x !== 'none').join(' · ');
    const join = (...v) => parts(...v) || '—';
    heading('Line specifications');
    grid([
      { head: '#', w: 20 }, { head: 'Product & notes' }, { head: 'Qty', w: 0.08, align: 'right' }, { head: 'Size', w: 0.12 },
      { head: 'Paper / GSM', w: 0.15 }, { head: 'Printing / colours', w: 0.14 }, { head: 'Lamination / finishing', w: 0.14 }, { head: 'Imposition / sheets', w: 0.12 }
    ], specLines.map((l, i) => [
      String(i + 1),
      { text: l.product || '—', sub: parts(l.productionNotes, l.additionalProcesses, l.artworkRef && `Artwork ${l.artworkRef}`) },
      l.quantity ? `${Number(l.quantity).toLocaleString('en-IN')}${l.unit ? ` ${l.unit}` : ''}` : '—',
      l.printSize || '—',
      join(l.paperType, l.gsm && `${l.gsm} gsm`),
      join(l.printMethod, COLOURS[l.colour] || l.colour),
      join(l.lamination, l.finishing),
      join(l.imposition, l.sheetCount && `${Number(l.sheetCount).toLocaleString('en-IN')} sheets`)
    ]), { size: 8 });
  }

  // ---- Items
  const items = (job.items || []).map((it, i) => {
    const isArea = it.itemType === 'Square Feet';
    const unit = isArea ? (it.unit === 'sqm' ? 'sqm' : 'sqft') : it.unit;
    const l = { unit, length: it.length, width: it.width, dimensionUnit: it.dimensionUnit };
    const size = isArea ? sizeLabel(l) : '';
    const area = isArea && it.totalSquareFeet > 0 ? areaLabel(it.totalSquareFeet, unit, it.dimensionUnit) : '';
    const qty = `${Number(it.quantity || 0).toLocaleString('en-IN')} ${isArea ? (Number(it.quantity) === 1 ? 'pc' : 'pcs') : it.unit || ''}`.trim();
    const amount = round2(isArea ? (it.totalSquareFeet || 0) * (it.unitPrice || 0) : (it.quantity || 0) * (it.unitPrice || 0));
    return [String(i + 1), { text: it.itemName || '', sub: [it.description, it.hsnCode && `HSN ${it.hsnCode}`].filter(Boolean).join(' · ') }, size || '—', area || '—', qty,
      ...(showPrices ? [`${money(it.unitPrice)}${isArea ? ` /${unit === 'sqm' ? 'sq m' : 'sq ft'}` : ''}`, money(amount)] : [])];
  });
  if ((job.designCharge?.amount || 0) > 0) {
    items.push([String(items.length + 1), { text: 'Design charge', sub: job.designCharge.sacCode ? `SAC ${job.designCharge.sacCode}` : '' }, '—', '—', '1', ...(showPrices ? [money(job.designCharge.amount), money(job.designCharge.amount)] : [])]);
  }
  heading('Items');
  if (items.length) {
    grid([
      { head: '#', w: 20 }, { head: 'Item & note' }, { head: 'Size', w: 0.13 }, { head: 'Area', w: 0.15 }, { head: 'Qty', w: 0.09, align: 'right' },
      ...(showPrices ? [{ head: 'Rate', w: 0.11, align: 'right' }, { head: 'Amount (excl. GST)', w: 0.13, align: 'right' }] : [])
    ], items);
    if (showPrices) {
      const sumLines = (job.items || []).reduce((s, it) => s + (it.itemTotal || 0), 0);
      const dc = job.designCharge || {};
      const total = round2(sumLines + (dc.totalAmount || (dc.amount || 0) * (1 + (dc.gstRate || 0) / 100)));
      ensure(18);
      doc.font(F.bold).fontSize(9.5).fillColor(ink).text(`Estimate incl. GST: ₹${money(total)}`, L, y + 4, { width: W, align: 'right' });
      y = doc.y + 2;
    }
  } else {
    doc.font(F.body).fontSize(9).fillColor(muted).text('No items on this job ticket.', L, y + 2);
    y = doc.y + 2;
  }

  // ---- Instructions
  const production = [ps.productionNotes, ps.additionalProcesses].filter(Boolean).join('\n');
  const notes = [job.description, job.specialInstructions, job.notes, production && `Production: ${production}`]
    .filter(Boolean).filter((v, i, all) => all.indexOf(v) === i).join('\n\n');
  heading('Instructions & notes');
  grid([{}], [[notes || ' ']], { head: false });

  // ---- Sign-off
  heading('Sign-off');
  grid([{ head: 'Designed by' }, { head: 'Printed by' }, { head: 'Checked (QC)' }, { head: 'Dispatched / delivered' }], [['\n\nName / date', '\n\nName / date', '\n\nName / date', '\n\nName / date']], { size: 8 });

  doc.font(F.body).fontSize(7.5).fillColor(muted).text(`Printed ${new Date().toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' })}`, L, Math.min(y + 8, bottom), { width: W, align: 'right' });
  return doc;
}

module.exports = { jobTicketPdf, jobNo };
