/**
 * Batch 3 review (2 Dec 2026): defects found while re-checking the 33
 * requirements against the code.
 *
 * - #33 The dashboard's unpaid bills and receivables must match the unpaid
 *   list they open (and the list's own view counts): same visibility (No-GST
 *   bills, a designer's job bills) and the same rule for "unpaid".
 * - #32 End-of-day verification: two submissions at the same moment record
 *   one verification and one balance adjustment, never two.
 * - #26/#28 The printing team's decisions and remarks reach the person who
 *   made the bill (in-app notifications).
 */
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Invoice = require('../src/models/Invoice');
const Job = require('../src/models/Job');
const Notification = require('../src/models/Notification');
const AccountTransaction = require('../src/models/AccountTransaction');
const CollectionVerification = require('../src/models/CollectionVerification');
const { generateToken } = require('../src/middleware/auth');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth, uniq } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let cust;
const as = (token) => ({
  get: (url) => request(app).get(url).set(auth(token)),
  post: (url, body) => request(app).post(url).set(auth(token)).send(body),
  patch: (url, body) => request(app).patch(url).set(auth(token)).send(body)
});
const INVOICING = ['Dashboard', 'Invoicing', 'Invoicing: View', 'Invoicing: Create & Edit'];

async function login(role, permissions, extra = {}) {
  const user = await User.create({
    email: `${role}-${uniq()}@example.test`, password: 'Passw0rd!', fullName: `Review ${role}`, role,
    dataScope: org.dataScope, companyName: 'Review Printers', status: 'active', isActive: true, permissions, ...extra
  });
  return { user, token: generateToken(user._id) };
}

beforeAll(async () => {
  await connectTestDb('batch3_review');
  org = await createOrg('b3review');
  cust = await make.customer(org.admin, { name: 'Lotus Events' });
  await CollectionVerification.createIndexes();
});
afterAll(disconnectTestDb);

/** What the dashboard, the unpaid list and the list's view counts say for one login. */
async function unpaidFigures(token) {
  const dash = (await as(token).get('/api/dashboard/stats')).body.stats;
  const list = (await as(token).get('/api/invoices?view=unpaid&limit=100')).body.data;
  const views = (await as(token).get('/api/invoices/stats/views')).body.data.stats;
  return {
    dashboard: { count: dash.unpaidInvoices, receivables: dash.receivables },
    list: { count: list.pagination.totalInvoices ?? list.pagination.total ?? list.invoices.length, numbers: list.invoices.map((i) => i.invoiceNumber).sort() },
    views: { count: views.unpaid, outstanding: views.outstanding }
  };
}

describe('#33 unpaid bills: the dashboard matches the list it opens', () => {
  test('for a login that may not see No-GST bills, and with legacy and refunded bills', async () => {
    const staff = await login('staff', INVOICING);
    // An ordinary unpaid bill, a No-GST one the login may not see, a legacy
    // bill with no stored balance, and a refunded one.
    await make.invoice(staff.user, cust, { invoiceNumber: `REV-OPEN-${uniq()}`, lines: [{ amount: 1000, rate: 0 }] });
    await make.invoice(staff.user, cust, { invoiceNumber: `REV-NOGST-${uniq()}`, noGst: true, lines: [{ amount: 500, rate: 0 }] });
    const legacy = await make.invoice(staff.user, cust, { invoiceNumber: `REV-LEGACY-${uniq()}`, lines: [{ amount: 300, rate: 0 }] });
    await Invoice.collection.updateOne({ _id: legacy._id }, { $unset: { balanceAmount: '' }, $set: { paymentStatus: 'pending' } });
    await make.invoice(staff.user, cust, { invoiceNumber: `REV-REFUND-${uniq()}`, status: 'refunded', lines: [{ amount: 200, rate: 0 }] });

    const f = await unpaidFigures(staff.token);
    expect(f.list.numbers.some((n) => n.startsWith('REV-NOGST'))).toBe(false);
    expect(f.list.numbers.some((n) => n.startsWith('REV-REFUND'))).toBe(false);
    expect(f.list.numbers.some((n) => n.startsWith('REV-LEGACY'))).toBe(true);
    expect(f.dashboard.count).toBe(f.list.count);
    expect(f.views.count).toBe(f.list.count);
    expect(f.dashboard.receivables).toBe(f.views.outstanding);
    // Only the open bill has a stored balance: ₹1,000.
    expect(f.dashboard.receivables).toBe(1000);
  });

  test("for a designer, whose list includes the bills of their job tickets", async () => {
    const designer = await login('designer', INVOICING);
    const job = await Job.create({ title: 'Designer job', customerId: cust._id, userId: designer.user._id, createdBy: designer.user._id, dataScope: org.dataScope, status: 'design_in_progress', priority: 'medium' });
    // A bill for the designer's job, raised by the admin.
    await make.invoice(org.admin, cust, { invoiceNumber: `REV-DJOB-${uniq()}`, jobId: job._id, lines: [{ amount: 700, rate: 0 }] });
    const f = await unpaidFigures(designer.token);
    expect(f.list.numbers.some((n) => n.startsWith('REV-DJOB'))).toBe(true);
    expect(f.dashboard.count).toBe(f.list.count);
    expect(f.views.count).toBe(f.list.count);
  });
});

describe('#32 end-of-day verification', () => {
  test('two submissions at once: one verification, one adjustment', async () => {
    const account = (await as(org.tokens.admin).post('/api/payment-accounts', { kind: 'cash', nickname: `Drawer ${uniq()}`, openingBalance: 1000, openingDate: '2026-11-01' })).body.data.account;
    const day = '2026-11-02';
    const results = await Promise.all([
      as(org.tokens.admin).post(`/api/payment-accounts/${account._id}/verify-day`, { day, counted: 950, note: 'Counted by Asha' }),
      as(org.tokens.admin).post(`/api/payment-accounts/${account._id}/verify-day`, { day, counted: 950, note: 'Counted by Ravi' })
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect(await CollectionVerification.countDocuments({ paymentAccountId: account._id, day })).toBe(1);
    expect(await AccountTransaction.countDocuments({ paymentAccountId: account._id, transactionType: 'adjustment' })).toBe(1);
    const summary = (await as(org.tokens.admin).get(`/api/payment-accounts/summary?from=${day}`)).body.data;
    expect(summary.accounts.find((a) => a._id === account._id).closing).toBe(950);
  });
});

describe('#26/#28 printing-team decisions and remarks are notified', () => {
  test('rejection and a doubt reach the bill maker; their reply reaches the reviewer', async () => {
    const maker = await login('staff', INVOICING);
    const reviewer = await login('staff', ['Dashboard', 'Invoicing', 'Invoicing: View', 'Invoicing: Approve'], { canViewAllData: true });
    const created = await as(maker.token).post('/api/invoices', {
      customerId: String(cust._id), status: 'sent', items: [{ itemName: 'Flex', quantity: 1, unit: 'pieces', unitPrice: 100, gstRate: 18 }]
    });
    expect(created.status).toBe(201);
    const inv = created.body.data.invoice;
    expect(inv.approval.status).toBe('pending');

    expect((await as(reviewer.token).post('/api/remarks', { entityType: 'invoice', entityId: inv._id, kind: 'doubt', text: 'Is the size 6x4 or 4x6?' })).status).toBe(201);
    expect((await as(reviewer.token).post(`/api/invoice-approvals/${inv._id}/reject`, { reason: 'Size unclear' })).status).toBe(200);
    const toMaker = await Notification.find({ recipient: maker.user._id }).lean();
    expect(toMaker.map((n) => n.type).sort()).toEqual(['invoice_review', 'remark']);
    expect(toMaker.find((n) => n.type === 'invoice_review').title).toMatch(/rejected/i);
    expect(toMaker.every((n) => String(n.entityId) === String(inv._id) && n.entityType === 'invoice')).toBe(true);

    // The maker answers; the reviewer who raised the doubt hears about it.
    expect((await as(maker.token).post('/api/remarks', { entityType: 'invoice', entityId: inv._id, kind: 'remark', text: '6 ft wide, 4 ft high' })).status).toBe(201);
    expect(await Notification.countDocuments({ recipient: reviewer.user._id, type: 'remark' })).toBe(1);
    // Nobody is notified of their own action, and other businesses hear nothing.
    expect(await Notification.countDocuments({ recipient: reviewer.user._id, type: 'invoice_review' })).toBe(0);
    expect(await Notification.countDocuments({ dataScope: { $ne: org.dataScope }, entityId: inv._id })).toBe(0);
    // The maker can open the notifications list.
    const list = await as(maker.token).get('/api/notifications');
    expect(list.status).toBe(200);
  });
});
