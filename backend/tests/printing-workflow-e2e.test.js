/**
 * The whole printing workflow through the API, as the shop runs it:
 * quotation (with an inches-sized line and a design charge) → job ticket →
 * production stages (proof gate, quality check, completion) → invoice from the
 * quotation → printing-team approval → part and final payments → receipts.
 *
 * Checks every figure (line amounts, CGST/SGST or IGST, design-charge GST,
 * totals, balances, receipt "as of" figures), who may do each step, and that
 * another business can see or change none of it.
 */
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Invoice = require('../src/models/Invoice');
const Job = require('../src/models/Job');
const PDFService = require('../src/services/PDFService');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

const FRONT_DESK = [
  'Dashboard', 'Customers', 'Customers: View',
  'Quotations', 'Quotations: View', 'Quotations: Create & Edit', 'Quotations: Change Status', 'Quotations: Convert to Invoice',
  'Jobs', 'Jobs: View', 'Jobs: Create & Edit', 'Jobs: Change Status',
  'Invoicing', 'Invoicing: View', 'Invoicing: Create & Edit', 'Invoicing: Download PDF',
  'Payments', 'Payments: View', 'Payments: Record Payment'
];
const PRINTING_TEAM = ['Dashboard', 'Jobs', 'Jobs: View', 'Jobs: Change Status', 'Invoicing', 'Invoicing: View', 'Invoicing: Approve', 'Invoicing: Download PDF'];

let org;
let other;
let desk; // staff1: raises quotations, jobs and bills, takes payments
let printer; // staff2: printing team
let kerala;
let karnataka;
const r2 = (n) => Math.round(n * 100) / 100;
const binary = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };
const api = (token) => ({
  get: (url) => request(app).get(url).set(auth(token)),
  post: (url, body) => request(app).post(url).set(auth(token)).send(body),
  put: (url, body) => request(app).put(url).set(auth(token)).send(body),
  patch: (url, body) => request(app).patch(url).set(auth(token)).send(body)
});

beforeAll(async () => {
  await connectTestDb('printing_workflow');
  org = await createOrg('pw', { staffPermissions: FRONT_DESK });
  other = await createOrg('pwx');
  await User.updateOne({ _id: org.staff2._id }, { $set: { permissions: PRINTING_TEAM, accessRoleName: 'Printing team', canViewAllData: true } });
  desk = org.tokens.staff1;
  printer = org.tokens.staff2;
  const Settings = require('../src/models/Settings');
  const settings = await Settings.getOrCreateSettings(org.admin._id);
  Object.assign(settings, { companyName: 'PW Printers', gstNumber: '32AAPFU0939F1Z4', companyAddress: { street: '1 Press Rd', city: 'Kochi', state: 'Kerala', zipCode: '682011' } });
  await settings.save();
  kerala = await make.customer(org.admin, { name: 'Kochi Cafe', state: 'Kerala', email: 'cafe@example.test' });
  karnataka = await make.customer(org.admin, { name: 'Bengaluru Books', state: 'Karnataka', gstNumber: '29AABCU9603R1ZJ' });
});
afterAll(disconnectTestDb);

describe('quotation → job → production → bill → approval → payment → receipt', () => {
  let job;
  let quotation;
  let invoice;
  const payments = [];

  test('a job ticket is opened for the enquiry', async () => {
    const res = await api(desk).post('/api/jobs', { title: 'Cafe menu cards and window banner', customerId: String(kerala._id), priority: 'high', status: 'inquiry' });
    expect(res.status).toBe(201);
    job = res.body.data.job;
  });

  test('the quotation prices an inches-sized banner, cards and a design charge', async () => {
    const res = await api(desk).post('/api/quotations', {
      customer_id: String(kerala._id), jobId: job._id, valid_until: new Date(Date.now() + 7 * 864e5).toISOString(),
      items: [
        // 36 × 24 in = 6 sq ft a piece; 2 pieces = 12 sq ft at ₹25 = ₹300.
        { item_name: 'Window banner, matte vinyl', unit: 'sqft', length: 3, width: 2, quantity: 2, unit_price: 25, tax_rate: 18, dimension_unit: 'in', hsn_code: '4911' },
        { item_name: 'Menu cards 300 GSM, both sides laminated', quantity: 1000, unit_price: 1.5, tax_rate: 5, hsn_code: '4911' }
      ],
      design_charge: 500, design_charge_tax_rate: 18
    });
    expect(res.status).toBe(201);
    quotation = res.body.data.quotation;
    expect(quotation.items[0]).toMatchObject({ dimension_unit: 'in', total_area: 12 });
    // Line totals include GST: 300 + 18% = 354; 1,500 + 5% = 1,575.
    expect(quotation.items.map((i) => r2(i.total_amount))).toEqual([354, 1575]);
    expect((await api(desk).patch(`/api/quotations/${quotation._id}/status`, { status: 'approved' })).status).toBe(200);
  });

  test('production: the proof gate holds; only an allowed login skips it, with a reason', async () => {
    const step = (token, status, extra = {}) => api(token).post(`/api/jobs/${job._id}/update-status`, { status, ...extra });
    expect((await step(desk, 'design_in_progress')).status).toBe(200);
    const blocked = await step(desk, 'design_approved');
    expect(blocked.status).toBe(409);
    expect((await step(desk, 'design_approved', { skipProof: true, skipProofReason: 'Repeat order' })).status).toBe(403);
    expect((await step(org.tokens.admin, 'design_approved', { skipProof: true, skipProofReason: 'Repeat order, same artwork' })).status).toBe(200);
    for (const s of ['production_ready', 'ready_for_print']) expect((await step(printer, s)).status).toBe(200);
    const stored = await Job.findById(job._id).lean();
    expect(stored.proofExemption).toMatchObject({ active: true, reason: 'Repeat order, same artwork' });
  });

  test('the job ticket prints for the shop floor, with and without prices', async () => {
    const pdf = await api(printer).get(`/api/jobs/${job._id}/pdf?prices=0`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await api(other.tokens.admin).get(`/api/jobs/${job._id}/pdf`)).status).toBe(404);
  });

  test('the quotation becomes a bill with exact figures; staff bills wait for review', async () => {
    const res = await api(desk).post(`/api/quotations/${quotation._id}/convert-to-invoice`, {});
    expect(res.status).toBe(201);
    invoice = res.body.data.invoice;
    expect(String(invoice.jobId)).toBe(String(job._id));
    expect(invoice.approval.status).toBe('pending');
    expect(invoice.items[0]).toMatchObject({ dimensionUnit: 'in' });
    // Lines: 300 @18% = 54; 1,500 @5% = 75. Design charge 500 @18% = 90.
    expect(invoice.items.map((l) => [r2(l.taxableValue), r2(l.gstAmount), r2(l.cgstAmount), r2(l.sgstAmount), r2(l.igstAmount)]))
      .toEqual([[300, 54, 27, 27, 0], [1500, 75, 37.5, 37.5, 0]]);
    expect(invoice).toMatchObject({ designChargeTaxableValue: 500, designChargeGstAmount: 90, designChargeCgstAmount: 45, designChargeSgstAmount: 45, designChargeIgstAmount: 0 });
    expect(r2(invoice.totalCgstAmount)).toBe(109.5);
    expect(r2(invoice.totalSgstAmount)).toBe(109.5);
    expect(r2(invoice.totalIgstAmount)).toBe(0);
    expect(r2(invoice.totalGstAmount)).toBe(219);
    expect(r2(invoice.totalAmount)).toBe(2519);
    expect(r2(invoice.balanceAmount)).toBe(2519);
    // Converting twice is refused.
    expect((await api(desk).post(`/api/quotations/${quotation._id}/convert-to-invoice`, {})).status).toBe(409);
    // A converted quotation is a draft: it is issued (numbered) before it can be paid.
    expect(invoice.status).toBe('draft');
    const issued = await api(desk).patch(`/api/invoices/${invoice._id}/issue`, {});
    expect(issued.status).toBe(200);
    expect(issued.body.data.invoice.invoiceNumber).toMatch(/^INV-/);
    expect(issued.body.data.invoice.approval.status).toBe('pending');
    invoice = issued.body.data.invoice;
  });

  test('before approval: PDF, payment, and balance correction are available', async () => {
    expect((await api(desk).get(`/api/invoices/${invoice._id}/pdf`)).status).toBe(200);
    const pending = await make.invoice(org.staff1, kerala, { approval: { status: 'pending' } });
    const pay = await api(desk).post('/api/payments', { customerId: String(kerala._id), invoiceId: pending._id, amount: 100, paymentMethod: 'upi', status: 'completed' });
    expect(pay.status).toBe(201);
    const fix = await api(org.tokens.admin).patch(`/api/invoices/${pending._id}/payment-status`, { manualPaidAmount: 50, reason: 'Cash taken earlier' });
    expect(fix.status).toBe(200);
    expect((await Invoice.findById(pending._id).lean()).paidAmount).toBe(150);
    expect((await Invoice.findById(invoice._id).lean()).paidAmount || 0).toBe(0);
    // The front desk cannot approve its own bill.
    expect((await api(desk).post(`/api/invoice-approvals/${invoice._id}/approve`, {})).status).toBe(403);
  });

  test('the printing team raises a doubt, then approves', async () => {
    const queue = await api(printer).get('/api/invoice-approvals/queue');
    expect(queue.status).toBe(200);
    expect(JSON.stringify(queue.body.data)).toContain(invoice.invoiceNumber);
    expect((await api(printer).post('/api/remarks', { entityType: 'invoice', entityId: invoice._id, kind: 'doubt', text: 'Banner size confirmed as 36 × 24 in?' })).status).toBe(201);
    const ok = await api(printer).post(`/api/invoice-approvals/${invoice._id}/approve`, { note: 'Size confirmed by phone' });
    expect(ok.status).toBe(200);
    const history = (await api(printer).get(`/api/invoice-approvals/${invoice._id}/history`)).body.data;
    expect(JSON.stringify(history)).toMatch(/approved/);
    // Another business cannot approve or read it.
    expect((await api(other.tokens.admin).post(`/api/invoice-approvals/${invoice._id}/approve`, {})).status).toBe(404);
    expect((await api(other.tokens.admin).get(`/api/invoices/${invoice._id}`)).status).toBe(404);
  });

  test('production finishes: quality check, then complete', async () => {
    for (const s of ['quality_check', 'completed']) {
      const res = await api(printer).post(`/api/jobs/${job._id}/update-status`, { status: s });
      expect([s, res.status]).toEqual([s, 200]);
    }
  });

  test('part payment, then the rest; overpaying is refused', async () => {
    const pay = async (amount, method, ref) => {
      const res = await api(desk).post('/api/payments', { customerId: String(kerala._id), invoiceId: invoice._id, amount, paymentMethod: method, referenceNumber: ref, status: 'completed' });
      expect(res.status).toBe(201);
      payments.push(res.body.data.payment);
      return Invoice.findById(invoice._id).lean();
    };
    let inv = await pay(1000, 'upi', 'UTR900001');
    expect([r2(inv.paidAmount), r2(inv.balanceAmount), inv.paymentStatus]).toEqual([1000, 1519, 'partial']);
    const over = await api(desk).post('/api/payments', { customerId: String(kerala._id), invoiceId: invoice._id, amount: 2000, paymentMethod: 'cash', status: 'completed' });
    expect(over.status).toBe(400);
    expect(over.body.code).toBe('AMOUNT_EXCEEDS_BALANCE');
    inv = await pay(1519, 'cash', 'CASH-1');
    expect([r2(inv.paidAmount), r2(inv.balanceAmount), inv.paymentStatus]).toEqual([2519, 0, 'paid']);
  });

  test('each receipt shows the bill as it stood at that payment, and downloads', async () => {
    const Payment = require('../src/models/Payment');
    const ledger = require('../src/services/paymentLedger');
    const { receiptSnapshots } = require('../src/routes/payments');
    const figures = async (p) => {
      const payment = await Payment.findById(p._id).lean();
      const allocations = ledger.allocationsOf(payment);
      const found = await Invoice.find({ _id: { $in: allocations.map((a) => a.invoiceId) } }).lean();
      const invoices = Object.fromEntries(found.map((i) => [String(i._id), i]));
      await receiptSnapshots(payment, allocations, invoices);
      return PDFService.paymentReceiptDocument(payment, invoices, {}, { currency: 'INR' }, allocations).items[0].cells;
    };
    expect(await figures(payments[0])).toMatchObject({ total: ['2,519.00'], before: ['0.00'], this: ['1,000.00'], after: ['1,519.00'] });
    expect(await figures(payments[1])).toMatchObject({ total: ['2,519.00'], before: ['1,000.00'], this: ['1,519.00'], after: ['0.00'] });
    for (const p of payments) {
      const pdf = await api(desk).get(`/api/payments/${p._id}/receipt?download=1`).buffer(true).parse(binary);
      expect(pdf.status).toBe(200);
      expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    }
    expect((await api(other.tokens.admin).get(`/api/payments/${payments[0]._id}/receipt`)).status).toBe(404);
  });

  test('the approved bill downloads for the front desk; the other staff member sees none of it', async () => {
    const pdf = await api(desk).get(`/api/invoices/${invoice._id}/pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    // An own-records login that did not raise the bill: not listed, not readable.
    await User.updateOne({ _id: org.manager._id }, { $set: { canViewAllData: false } });
    expect((await api(org.tokens.manager).get(`/api/invoices/${invoice._id}`)).status).toBe(404);
    await User.updateOne({ _id: org.manager._id }, { $set: { canViewAllData: true } });
  });

  test('approval counts: managers see them, the front desk does not', async () => {
    const stats = await api(org.tokens.manager).get('/api/invoice-approvals/stats');
    expect(stats.status).toBe(200);
    expect(stats.body.data.approved).toBeGreaterThanOrEqual(1);
    expect((await api(desk).get('/api/invoice-approvals/stats')).status).toBe(403);
  });
});

test('an inter-state customer is billed IGST only, design charge included', async () => {
  const res = await api(org.tokens.admin).post('/api/invoices', {
    customerId: String(karnataka._id), items: [{ itemName: 'Book covers', quantity: 200, unitPrice: 12.5, gstRate: 18, hsnCode: '4911' }],
    designCharge: 1000, designChargeGstRate: 18, designChargeSacCode: '998391', status: 'sent'
  });
  expect(res.status).toBe(201);
  const inv = res.body.data.invoice;
  expect(inv.approval.status).toBe('approved'); // raised by the admin
  expect(inv.isInterState).toBe(true);
  // 2,500 + 1,000 design = 3,500 taxable; IGST 18% = 630.
  expect([r2(inv.totalCgstAmount), r2(inv.totalSgstAmount), r2(inv.totalIgstAmount), r2(inv.totalAmount)]).toEqual([0, 0, 630, 4130]);
  expect(r2(inv.designChargeIgstAmount)).toBe(180);
});

test('a GST rate outside the slabs and a malformed SAC are refused', async () => {
  const base = { customerId: String(kerala._id), status: 'sent' };
  expect((await api(org.tokens.admin).post('/api/invoices', { ...base, items: [{ itemName: 'X', quantity: 1, unitPrice: 10, gstRate: 13 }] })).status).toBe(400);
  expect((await api(org.tokens.admin).post('/api/invoices', { ...base, items: [], designCharge: 100, designChargeGstRate: 18, designChargeSacCode: '9983' })).status).toBe(400);
});
