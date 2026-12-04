/**
 * Receipt figures as of each payment (invoice total, paid before, this
 * payment, balance after — unchanged by later payments), end-of-day
 * collection verification (expected vs counted, required note, variance
 * posted with the adjustment logic, once per account per day, permissions),
 * design-charge and GST statement exports, and customer statements kept to
 * logins that see all records.
 */
const request = require('supertest');
const ExcelJS = require('exceljs');
const app = require('../src/app');
const User = require('../src/models/User');
const AccountTransaction = require('../src/models/AccountTransaction');
const PaymentAccount = require('../src/models/PaymentAccount');
const CollectionVerification = require('../src/models/CollectionVerification');
const PDFService = require('../src/services/PDFService');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let other;
let cust;
const api = (token) => ({
  get: (url) => request(app).get(url).set(auth(token)),
  post: (url, body) => request(app).post(url).set(auth(token)).send(body)
});
const binary = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };
const today = () => new Date(Date.now() + 330 * 60000).toISOString().slice(0, 10);

beforeAll(async () => {
  await connectTestDb('receipts_verification');
  await AccountTransaction.syncIndexes();
  await PaymentAccount.syncIndexes();
  await CollectionVerification.syncIndexes();
  org = await createOrg('rv', { staffPermissions: ['Dashboard', 'Customers', 'Invoicing', 'Payments', 'Accounts', 'Accounts: View'] });
  other = await createOrg('rvx');
  cust = await make.customer(org.admin, { name: 'Receipt Customer' });
  const Settings = require('../src/models/Settings');
  const settings = await Settings.getOrCreateSettings(org.admin._id);
  Object.assign(settings, { companyName: 'RV Printers', gstNumber: '32AAPFU0939F1Z4', companyAddress: { street: '1 Press Rd', city: 'Kochi', state: 'Kerala', zipCode: '682011' } });
  await settings.save();
});
afterAll(disconnectTestDb);

describe('payment receipt', () => {
  test('shows invoice total, paid before, this payment and balance after — as of that payment', async () => {
    const inv = (await api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), items: [{ itemName: 'Posters', quantity: 10, unitPrice: 100, gstRate: 0 }], status: 'sent' })).body.data.invoice;
    const pay = async (amount, ref) => (await api(org.tokens.admin).post('/api/payments', { customerId: String(cust._id), invoiceId: inv._id, amount, paymentMethod: 'upi', referenceNumber: ref, status: 'completed' })).body.data.payment;
    const first = await pay(400, 'UTR111');
    const second = await pay(300, 'UTR222');
    // Rebuild the first receipt's document after the second payment: its figures stay as they were.
    const Payment = require('../src/models/Payment');
    const ledger = require('../src/services/paymentLedger');
    const Invoice = require('../src/models/Invoice');
    const docFor = async (p) => {
      const payment = await Payment.findById(p._id).lean();
      const allocations = ledger.allocationsOf(payment);
      const found = await Invoice.find({ _id: { $in: allocations.map((a) => a.invoiceId) } }).lean();
      const invoices = Object.fromEntries(found.map((i) => [String(i._id), i]));
      // The receipt PDF itself is served.
      const res = await api(org.tokens.admin).get(`/api/payments/${p._id}/receipt`);
      expect(res.status).toBe(200);
      return { payment, allocations, invoices };
    };
    // The route's own snapshot step, then the receipt document built from it.
    const snapshot = async (p) => {
      const { payment, allocations, invoices } = await docFor(p);
      const receiptSnapshots = require('../src/routes/payments').receiptSnapshots;
      await receiptSnapshots(payment, allocations, invoices);
      return PDFService.paymentReceiptDocument(payment, invoices, {}, { currency: 'INR' }, allocations);
    };
    const d1 = await snapshot(first);
    expect(d1.items[0].cells).toMatchObject({ total: ['1,000.00'], before: ['0.00'], this: ['400.00'], after: ['600.00'] });
    expect(d1.meta.find((m) => m.label === 'Reference').value).toBe('UTR111');
    expect(d1.summary.find((s) => s.label === 'Balance Still Due on These Invoices').value).toBe('INR 600.00');
    expect(d1.summary.find((s) => s.label === 'Total Paid So Far on These Invoices').value).toBe('INR 400.00');
    const d2 = await snapshot(second);
    expect(d2.items[0].cells).toMatchObject({ before: ['400.00'], this: ['300.00'], after: ['300.00'] });
  });
});

describe('end-of-day collection verification', () => {
  let cash;
  beforeAll(async () => {
    cash = (await api(org.tokens.admin).post('/api/payment-accounts', { kind: 'cash', nickname: 'Cash drawer', openingBalance: 1000, openingDate: '2026-10-01' })).body.data.account;
    await api(org.tokens.admin).post('/api/payments', { customerId: String(cust._id), amount: 250, paymentMethod: 'cash', paymentAccountId: cash._id, status: 'completed' });
  });

  test('records expected, counted, variance, note, verifier and time; posts the variance', async () => {
    expect((await api(org.tokens.admin).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: today(), counted: 1240 })).status).toBe(400); // note required
    const res = await api(org.tokens.admin).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: today(), counted: 1240, note: 'Counted at 8 pm; ₹10 short' });
    expect(res.status).toBe(201);
    expect(res.body.data.verification).toMatchObject({ expected: 1250, counted: 1240, variance: -10, note: 'Counted at 8 pm; ₹10 short', verifiedByName: expect.any(String) });
    expect(res.body.data.verification.adjustmentEntryId).toBeTruthy();
    const adj = await AccountTransaction.findById(res.body.data.verification.adjustmentEntryId).lean();
    expect(adj).toMatchObject({ transactionType: 'adjustment', adjustmentDirection: 'out', amount: 10 });
    // The books now agree with the count.
    const summary = await api(org.tokens.admin).get(`/api/payment-accounts/summary?from=${today()}`);
    expect(summary.body.data.accounts.find((a) => a._id === cash._id).closing).toBe(1240);
  });

  test('once per account per day; listed; future days refused', async () => {
    expect((await api(org.tokens.admin).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: today(), counted: 1240, note: 'again' })).status).toBe(409);
    expect((await api(org.tokens.admin).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: '2999-01-01', counted: 1, note: 'future' })).status).toBe(400);
    const list = await api(org.tokens.admin).get(`/api/payment-accounts/verifications?from=${today()}&to=${today()}`);
    expect(list.status).toBe(200);
    expect(list.body.data.verifications).toHaveLength(1);
  });

  test('verifying needs Accounts: Create & Edit; another business sees nothing', async () => {
    expect((await api(org.tokens.staff1).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: '2026-11-01', counted: 1000, note: 'Try' })).status).toBe(403);
    expect((await api(other.tokens.admin).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: '2026-11-01', counted: 1000, note: 'Try' })).status).toBe(404);
    expect((await api(other.tokens.admin).get('/api/payment-accounts/verifications')).body.data.verifications).toHaveLength(0);
  });

  test('a matching count posts nothing', async () => {
    const res = await api(org.tokens.admin).post(`/api/payment-accounts/${cash._id}/verify-day`, { day: '2026-11-02', counted: 1000, note: 'Matches' });
    expect(res.status).toBe(201);
    expect(res.body.data.verification.variance).toBe(0);
    expect(res.body.data.verification.adjustmentEntryId).toBeUndefined();
  });
});

describe('exports', () => {
  test('design charges month by month: Excel, CSV and PDF', async () => {
    const year = Number(today().slice(0, 4));
    const month = Number(today().slice(5, 7));
    await api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), items: [], designCharge: 800, designChargeGstRate: 18, designChargeSacCode: '998391', status: 'sent' });
    const x = await api(org.tokens.admin).get(`/api/reports/design-charges/export?year=${year}&month=${month}&format=xlsx`).buffer(true).parse(binary);
    expect(x.status).toBe(200);
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(x.body);
    const rows = [];
    wb.worksheets[0].eachRow((r) => rows.push(r.values.slice(1)));
    const data = rows.find((r) => r[6] === '998391');
    expect(data).toBeTruthy();
    expect(data.slice(8)).toEqual([800, 144, 944]);
    const csv = await api(org.tokens.admin).get(`/api/reports/design-charges/export?year=${year}&month=${month}&format=csv`);
    expect(csv.text).toMatch(/998391/);
    const pdf = await api(org.tokens.admin).get(`/api/reports/design-charges/export?year=${year}&format=pdf`).buffer(true).parse(binary);
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await api(org.tokens.staff1).get(`/api/reports/design-charges/export?year=${year}`)).status).toBe(403);
  });

  test('GST statement as a PDF alongside the workbook', async () => {
    const m = today().slice(0, 7);
    const pdf = await api(org.tokens.admin).get(`/api/gst-reports/export?period=month&month=${m}&format=pdf`).buffer(true).parse(binary);
    expect(pdf.status).toBe(200);
    expect(pdf.headers['content-type']).toBe('application/pdf');
    expect(pdf.body.subarray(0, 5).toString()).toBe('%PDF-');
  });
});

test('customer statements need "view all data" (own-records logins would see others\' bills)', async () => {
  await User.updateOne({ _id: org.staff1._id }, { $set: { permissions: ['Dashboard', 'Customers', 'Invoicing'], canViewAllData: false } });
  const own = await api(org.tokens.staff1).get(`/api/statements/customer/${cust._id}`);
  expect(own.status).toBe(403);
  expect(own.body.code).toBe('OWN_RECORDS_ONLY');
  expect((await api(org.tokens.admin).get(`/api/statements/customer/${cust._id}?format=xlsx`)).status).toBe(200);
  expect((await api(org.tokens.admin).get(`/api/statements/customer/${cust._id}?format=pdf`)).status).toBe(200);
});
