/**
 * Payment allocation audit: which recorded payments are not (or wrongly)
 * applied to invoices. READ ONLY — this script has no write mode. It lists
 * findings and what a person could do about each; every fix is made through
 * the app (Payments → Allocate to invoices, Invoices → Correct balance) so it
 * is logged and goes through the same checks as any payment change.
 *
 *   node scripts/auditPaymentAllocations.js [--out dir] [--scope <dataScope>]
 *
 * Writes payment-allocation-audit.csv / .json (default: cwd). Companion to
 * reconcileInvoicePayments.js, which looks at the invoice side.
 *
 * Findings
 *   ADVANCE_UNAPPLIED          received money with nothing (or only part) applied; the customer
 *                              still has unpaid invoices it could be applied to
 *   ADVANCE_ON_ACCOUNT         the same with no unpaid invoice to apply it to (informational)
 *   ALLOCATION_WRONG_CUSTOMER  applied to another customer's invoice
 *   ALLOCATION_INVOICE_MISSING applied to an invoice that no longer exists
 *   ALLOCATION_ON_UNPAYABLE    applied to a draft or cancelled invoice
 *   ALLOCATION_EXCEEDS_PAYMENT allocations add up to more than the payment
 *   INVOICE_OVER_ALLOCATED     received payments applied to an invoice exceed what it is owed
 *   LEGACY_INVOICE_LINK_ONLY   an older record linked by invoiceId only (read as applied in full)
 *   POSSIBLE_DUPLICATE         same customer, amount, day, method and reference as another received payment
 */
require('dotenv').config();
const fs = require('fs');
const path = require('path');
const mongoose = require('mongoose');

const HALF = 0.005;
const round2 = (n) => Math.round((Number(n || 0) + Number.EPSILON) * 100) / 100;
const OPEN = (inv) => !['draft', 'cancelled', 'refunded'].includes(inv.status) && round2(inv.totalAmount + (inv.debitNoteTotal || 0) - (inv.creditNoteApplied || 0) - (inv.paidAmount || 0)) > HALF;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');

function allocationsOf(p) {
  if (p.allocations && p.allocations.length) return { list: p.allocations.map((a) => ({ invoiceId: String(a.invoiceId), amount: round2(a.amount) })), legacy: false };
  if (p.invoiceId) return { list: [{ invoiceId: String(p.invoiceId), amount: round2(p.amount) }], legacy: true };
  return { list: [], legacy: false };
}

/** payments, invoices: plain documents. Returns { rows, summary }. */
function analyse(payments, invoices) {
  const byId = new Map(invoices.map((i) => [String(i._id), i]));
  const openByCustomer = new Map();
  for (const inv of invoices) {
    if (!OPEN(inv)) continue;
    const k = String(inv.customerId);
    if (!openByCustomer.has(k)) openByCustomer.set(k, []);
    openByCustomer.get(k).push(inv);
  }
  const appliedToInvoice = new Map();
  const rows = [];
  const add = (p, issue, detail, suggestion) =>
    rows.push({ paymentId: p.paymentId || String(p._id), receipt: p.receiptNumber || '', customer: p.customerName || String(p.customerId), date: day(p.paymentDate), status: p.status, amount: round2(p.amount), issue, detail, suggestion });

  const seen = new Map();
  for (const p of payments) {
    const { list, legacy } = allocationsOf(p);
    const total = round2(list.reduce((s, a) => s + a.amount, 0));
    if (p.status === 'completed') {
      for (const a of list) appliedToInvoice.set(a.invoiceId, round2((appliedToInvoice.get(a.invoiceId) || 0) + a.amount));
      const left = round2(p.amount - total);
      if (left > HALF) {
        const open = openByCustomer.get(String(p.customerId)) || [];
        if (open.length) add(p, 'ADVANCE_UNAPPLIED', `₹${left} not applied; open invoices: ${open.map((i) => i.invoiceNumber).join(', ')}`, 'Payments → Allocate to invoices');
        else add(p, 'ADVANCE_ON_ACCOUNT', `₹${left} on account; no unpaid invoice`, 'None needed until the customer is billed');
      }
      const key = [String(p.customerId), round2(p.amount), day(p.paymentDate), p.paymentMethod, (p.referenceNumber || '').trim().toLowerCase()].join('|');
      if (seen.has(key)) add(p, 'POSSIBLE_DUPLICATE', `Same as ${seen.get(key)}`, 'Check the receipt book; delete one if it is a repeat');
      else seen.set(key, p.paymentId || String(p._id));
    }
    if (legacy) add(p, 'LEGACY_INVOICE_LINK_ONLY', 'Linked through invoiceId only', 'None needed; reads as applied in full');
    if (total > p.amount + HALF) add(p, 'ALLOCATION_EXCEEDS_PAYMENT', `Allocations ₹${total} > payment ₹${round2(p.amount)}`, 'Payments → Change allocation');
    for (const a of list) {
      const inv = byId.get(a.invoiceId);
      if (!inv) add(p, 'ALLOCATION_INVOICE_MISSING', `Invoice ${a.invoiceId} not found`, 'Payments → Change allocation (take it off)');
      else {
        if (String(inv.customerId) !== String(p.customerId)) add(p, 'ALLOCATION_WRONG_CUSTOMER', `${inv.invoiceNumber} belongs to ${inv.customerName || inv.customerId}`, 'Payments → Change allocation');
        if (['draft', 'cancelled'].includes(inv.status)) add(p, 'ALLOCATION_ON_UNPAYABLE', `${inv.invoiceNumber} is ${inv.status}`, 'Payments → Change allocation');
      }
    }
  }
  for (const [id, applied] of appliedToInvoice) {
    const inv = byId.get(id);
    if (!inv) continue;
    const owed = round2(inv.totalAmount + (inv.debitNoteTotal || 0) - (inv.creditNoteApplied || 0));
    if (applied > owed + HALF) rows.push({ paymentId: '', receipt: '', customer: inv.customerName || '', date: '', status: '', amount: applied, issue: 'INVOICE_OVER_ALLOCATED', detail: `${inv.invoiceNumber}: received ₹${applied} applied, owed ₹${owed}`, suggestion: 'Move the excess to another invoice or leave it on account' });
  }
  const byIssue = {};
  for (const r of rows) byIssue[r.issue] = (byIssue[r.issue] || 0) + 1;
  return { rows, summary: { paymentsScanned: payments.length, invoicesScanned: invoices.length, findings: rows.length, byIssue } };
}

const toCsv = (rows) => {
  if (!rows.length) return '';
  const cols = Object.keys(rows[0]);
  const esc = (v) => (/[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : String(v ?? ''));
  return [cols.join(','), ...rows.map((r) => cols.map((c) => esc(r[c])).join(','))].join('\n');
};

async function main() {
  const args = process.argv.slice(2);
  const opt = (n) => (args.includes(n) ? args[args.indexOf(n) + 1] : undefined);
  const outDir = path.resolve(opt('--out') || process.cwd());
  const scope = opt('--scope');
  mongoose.set('autoIndex', false);
  mongoose.set('autoCreate', false);
  await mongoose.connect(process.env.MONGODB_URI);
  const db = mongoose.connection.db;
  console.log('READ ONLY — nothing will be changed\n');
  const filter = scope ? { dataScope: scope } : {};
  const payments = await db.collection('payments').find(filter).sort({ paymentDate: 1, createdAt: 1 }).toArray();
  const invoices = await db.collection('invoices').find(filter).toArray();
  const { rows, summary } = analyse(payments, invoices);
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, 'payment-allocation-audit.csv'), toCsv(rows));
  fs.writeFileSync(path.join(outDir, 'payment-allocation-audit.json'), JSON.stringify({ generatedAt: new Date().toISOString(), scope: scope || 'all', summary, rows }, null, 2));
  console.log(JSON.stringify(summary, null, 2));
  console.log(`\nReport: ${path.join(outDir, 'payment-allocation-audit.csv')}`);
  await mongoose.disconnect();
}

if (require.main === module) {
  main().catch(async (e) => { console.error('Audit failed:', e.message); await mongoose.disconnect().catch(() => {}); process.exit(1); });
}

module.exports = { analyse, toCsv };
