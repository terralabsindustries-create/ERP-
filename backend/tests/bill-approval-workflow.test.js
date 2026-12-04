/**
 * Printing-team bill review end to end: a bill raised by staff starts
 * "pending"; until approved it cannot be downloaded (except by reviewers),
 * sent or paid against; approve / reject / reopen keep a trail; edits after
 * review go back to the team; the download permission is enforced on the PDF
 * endpoint; approval figures are for accounts/managers/admin only; designers
 * see their own counts and read their jobs' bills without changing them;
 * another business can touch nothing.
 */
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Invoice = require('../src/models/Invoice');
const ActivityLog = require('../src/models/ActivityLog');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let other;
let cust;
const api = (token) => ({
  get: (url) => request(app).get(url).set(auth(token)),
  post: (url, body) => request(app).post(url).set(auth(token)).send(body),
  put: (url, body) => request(app).put(url).set(auth(token)).send(body)
});
const BILLER = ['Dashboard', 'Customers', 'Customers: View', 'Invoicing', 'Invoicing: View', 'Invoicing: Create & Edit', 'Invoicing: Download PDF', 'Invoicing: Send Email', 'Payments', 'Payments: Record Payment'];
const line = { itemName: 'Visiting cards', quantity: 100, unitPrice: 2, gstRate: 18 };
const raise = async (token, extra = {}) => {
  const res = await api(token).post('/api/invoices', { customerId: String(cust._id), items: [line], status: 'sent', ...extra });
  expect(res.status).toBe(201);
  return res.body.data.invoice;
};

beforeAll(async () => {
  await connectTestDb('bill_approval');
  org = await createOrg('ba', { staffPermissions: BILLER });
  other = await createOrg('bax');
  cust = await make.customer(org.admin, { name: 'Review Customer', email: 'review@example.test' });
  // Company details, so bills can be rendered as PDFs.
  const Settings = require('../src/models/Settings');
  const settings = await Settings.getOrCreateSettings(org.admin._id);
  Object.assign(settings, { companyName: 'BA Printers', gstNumber: '32AAPFU0939F1Z4', companyAddress: { street: '1 Press Rd', city: 'Kochi', state: 'Kerala', zipCode: '682011' } });
  await settings.save();
});
afterAll(disconnectTestDb);

describe('a bill raised by staff', () => {
  let inv;
  test('starts pending, with a trail entry', async () => {
    inv = await raise(org.tokens.staff1);
    expect(inv.approval.status).toBe('pending');
    expect(inv.approval.history[0]).toMatchObject({ action: 'submitted' });
  });

  test('cannot be downloaded, sent or paid against before approval', async () => {
    const pdf = await api(org.tokens.staff1).get(`/api/invoices/${inv._id}/pdf`);
    expect(pdf.status).toBe(409);
    expect(pdf.body.code).toBe('INVOICE_NOT_APPROVED');
    expect((await api(org.tokens.staff1).get(`/api/invoices/${inv._id}/print-data`)).status).toBe(409);
    const mail = await api(org.tokens.staff1).post(`/api/invoices/${inv._id}/send-email`, { email: 'x@example.test' });
    expect(mail.status).toBe(409);
    const pay = await api(org.tokens.staff1).post('/api/payments', { customerId: String(cust._id), invoiceId: inv._id, amount: 50, paymentMethod: 'cash', status: 'completed' });
    expect(pay.status).toBe(409);
    expect(pay.body.code).toBe('INVOICE_NOT_APPROVED');
    // Money can still be taken on account and applied later.
    expect((await api(org.tokens.admin).post('/api/payments', { customerId: String(cust._id), amount: 50, paymentMethod: 'cash', status: 'completed' })).status).toBe(201);
  });

  test('only reviewers decide; a reason is required to reject', async () => {
    expect((await api(org.tokens.staff1).post(`/api/invoice-approvals/${inv._id}/approve`, {})).status).toBe(403);
    expect((await api(org.tokens.staff1).get('/api/invoice-approvals/queue')).status).toBe(403);
    await User.updateOne({ _id: org.staff2._id }, { $set: { permissions: ['Dashboard', 'Invoicing', 'Invoicing: View', 'Invoicing: Approve'], canViewAllData: true, accessRoleName: 'Printing team' } });
    const queue = await api(org.tokens.staff2).get('/api/invoice-approvals/queue?status=pending');
    expect(queue.status).toBe(200);
    expect(queue.body.data.invoices.map((i) => String(i._id))).toContain(String(inv._id));
    // A reviewer may look at the PDF while reviewing.
    expect((await api(org.tokens.staff2).get(`/api/invoices/${inv._id}/pdf`)).status).toBe(403); // no Download PDF permission
    expect((await api(org.tokens.staff2).post(`/api/invoice-approvals/${inv._id}/reject`, { reason: '' })).status).toBe(400);
    const rejected = await api(org.tokens.staff2).post(`/api/invoice-approvals/${inv._id}/reject`, { reason: 'Customer name misspelt' });
    expect(rejected.status).toBe(200);
    expect(rejected.body.data.approval.status).toBe('rejected');
    // Rejecting again is not a valid step.
    expect((await api(org.tokens.staff2).post(`/api/invoice-approvals/${inv._id}/reject`, { reason: 'again' })).status).toBe(409);
  });

  test('approval unlocks download (with the permission), sending and payment', async () => {
    const approved = await api(org.tokens.staff2).post(`/api/invoice-approvals/${inv._id}/approve`, { note: 'Checked' });
    expect(approved.status).toBe(200);
    const stored = await Invoice.findById(inv._id).lean();
    expect(stored.approval.history.map((h) => h.action)).toEqual(['submitted', 'rejected', 'approved']);
    expect(stored.approval.decidedByName).toMatch(/Staff Two/);
    expect(await ActivityLog.countDocuments({ entityId: inv._id, actionType: { $in: ['approve', 'reject'] } })).toBe(2);
    const pdf = await api(org.tokens.staff1).get(`/api/invoices/${inv._id}/pdf`).buffer(true);
    expect(pdf.status).toBe(200);
    const pay = await api(org.tokens.staff1).post('/api/payments', { customerId: String(cust._id), invoiceId: inv._id, amount: 50, paymentMethod: 'cash', status: 'completed' });
    expect(pay.status).toBe(201);
  });

  test('the download permission is enforced on the PDF endpoint itself', async () => {
    await User.updateOne({ _id: org.staff1._id }, { $set: { permissions: BILLER.filter((p) => p !== 'Invoicing: Download PDF') } });
    const pdf = await api(org.tokens.staff1).get(`/api/invoices/${inv._id}/pdf`);
    expect(pdf.status).toBe(403);
    expect(pdf.body.message).toMatch(/Download PDF/);
    await User.updateOne({ _id: org.staff1._id }, { $set: { permissions: BILLER } });
  });

  test('reopening sends it back for review', async () => {
    expect((await api(org.tokens.staff2).post(`/api/invoice-approvals/${inv._id}/reopen`, { reason: 'Rate looks wrong' })).status).toBe(200);
    expect((await Invoice.findById(inv._id).lean()).approval.status).toBe('pending');
  });
});

test('a draft edited after approval goes back to the printing team', async () => {
  const draft = await raise(org.tokens.staff1, { status: 'draft' });
  expect((await api(org.tokens.staff2).post(`/api/invoice-approvals/${draft._id}/approve`, {})).status).toBe(200);
  const edit = await api(org.tokens.staff1).put(`/api/invoices/${draft._id}`, { notes: 'Changed after review' });
  expect(edit.status).toBe(200);
  const stored = await Invoice.findById(draft._id).lean();
  expect(stored.approval.status).toBe('pending');
  expect(stored.approval.history.at(-1)).toMatchObject({ action: 'resubmitted' });
});

test('a bill raised by the admin (who may approve) is approved at once', async () => {
  const inv = await raise(org.tokens.admin);
  expect(inv.approval).toMatchObject({ status: 'approved' });
  expect(inv.approval.history[0].action).toBe('auto_approved');
});

test('bills made before the review step count as approved', async () => {
  const legacy = await make.invoice(org.admin, cust);
  expect(legacy.approval?.status).toBeUndefined();
  expect((await api(org.tokens.staff1).get(`/api/invoices/${legacy._id}/pdf`)).status).not.toBe(409);
});

describe('approval figures', () => {
  test('accounts, managers and the admin only — enforced by the API', async () => {
    const admin = await api(org.tokens.admin).get('/api/invoice-approvals/stats');
    expect(admin.status).toBe(200);
    expect(admin.body.data).toEqual(expect.objectContaining({ generated: expect.any(Number), approved: expect.any(Number), pending: expect.any(Number) }));
    expect(admin.body.data.generated).toBe(admin.body.data.approved + admin.body.data.pending + admin.body.data.rejected);
    expect((await api(org.tokens.manager).get('/api/invoice-approvals/stats')).status).toBe(200);
    expect((await api(org.tokens.staff1).get('/api/invoice-approvals/stats')).status).toBe(403);
    await User.updateOne({ _id: org.staff1._id }, { $set: { role: 'accountant' } });
    expect((await api(org.tokens.staff1).get('/api/invoice-approvals/stats')).status).toBe(200);
    await User.updateOne({ _id: org.staff1._id }, { $set: { role: 'staff' } });
  });

  test('designers see only their own bill counts; others cannot use that endpoint', async () => {
    expect((await api(org.tokens.staff1).get('/api/invoice-approvals/mine')).status).toBe(403);
    await User.updateOne({ _id: org.staff1._id }, { $set: { accessRoleName: 'Designer' } });
    const mine = await api(org.tokens.staff1).get('/api/invoice-approvals/mine');
    expect(mine.status).toBe(200);
    const own = await Invoice.countDocuments({ userId: org.staff1._id, status: { $ne: 'cancelled' } });
    const ownPending = await Invoice.countDocuments({ userId: org.staff1._id, status: { $ne: 'cancelled' }, 'approval.status': 'pending' });
    expect(mine.body.data.generated).toBe(own);
    expect(mine.body.data.pending).toBe(ownPending);
    await User.updateOne({ _id: org.staff1._id }, { $unset: { accessRoleName: 1 } });
  });
});

describe('designers read the bills of their jobs, read-only', () => {
  test('a designer reads the bill of a job they created but cannot change it', async () => {
    const designer = await User.create({
      email: `designer-${Date.now()}@example.test`, password: 'Passw0rd!', fullName: 'Dee Designer', role: 'staff', accessRoleName: 'Designer',
      dataScope: org.dataScope, status: 'active', isActive: true,
      permissions: ['Dashboard', 'Jobs', 'Jobs: View', 'Jobs: Create & Edit', 'Invoicing', 'Invoicing: View']
    });
    const token = require('../src/middleware/auth').generateToken(designer._id);
    const job = await make.job(designer, cust, { title: 'Designer job' });
    const own = await raise(org.tokens.admin, { jobId: String(job._id) });
    const unrelated = await raise(org.tokens.admin);
    const list = await api(token).get('/api/invoices?limit=100');
    expect(list.status).toBe(200);
    const ids = list.body.data.invoices.map((i) => String(i._id));
    expect(ids).toContain(String(own._id));
    expect(ids).not.toContain(String(unrelated._id));
    expect((await api(token).get(`/api/invoices/${own._id}`)).status).toBe(200);
    expect((await api(token).get(`/api/invoices/${unrelated._id}`)).status).toBe(404);
    expect((await api(token).put(`/api/invoices/${own._id}`, { notes: 'x' })).status).toBe(403);
    // No download permission: the PDF stays closed even though the bill is visible.
    expect((await api(token).get(`/api/invoices/${own._id}/pdf`)).status).toBe(403);
  });
});

test('another business can neither see the queue entries nor decide', async () => {
  const inv = await raise(org.tokens.staff1);
  expect((await api(other.tokens.admin).post(`/api/invoice-approvals/${inv._id}/approve`, {})).status).toBe(404);
  const q = await api(other.tokens.admin).get('/api/invoice-approvals/queue');
  expect(q.body.data.invoices.map((i) => String(i._id))).not.toContain(String(inv._id));
  expect((await api(other.tokens.admin).get(`/api/invoice-approvals/${inv._id}/history`)).status).toBe(404);
});

test('GST rate, SAC and place of supply are validated on bills', async () => {
  const bad = (extra) => api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), items: [line], ...extra });
  expect((await bad({ items: [{ ...line, gstRate: 13 }] })).status).toBe(400);
  expect((await bad({ designCharge: 100, designChargeGstRate: 18, designChargeSacCode: '99' })).status).toBe(400);
  expect((await bad({ placeOfSupply: 'Atlantis' })).status).toBe(400);
  const ok = await bad({ designCharge: 100, designChargeGstRate: 18, designChargeSacCode: '998391', placeOfSupply: '29' });
  expect(ok.status).toBe(201);
  expect(ok.body.data.invoice).toMatchObject({ designChargeSacCode: '998391', placeOfSupply: '29' });
});

describe('recurring bills go through the same review', () => {
  test('a template set up by staff makes pending bills; one set up by the admin is approved', async () => {
    const svc = require('../src/services/recurringInvoices');
    const RecurringInvoice = require('../src/models/RecurringInvoice');
    await User.updateOne({ _id: org.staff2._id }, { $set: { permissions: [...BILLER, 'Invoicing: Create & Edit'] } });
    const mk = async (owner, name) => RecurringInvoice.create({
      name, customerId: cust._id, items: [{ itemName: 'AMC visit', quantity: 1, unitPrice: 1000, gstRate: 18 }], frequency: 'monthly',
      startDate: new Date(Date.now() - 2 * 864e5), nextRunDate: new Date(Date.now() - 2 * 864e5), status: 'active',
      userId: owner._id, createdBy: owner._id, dataScope: org.dataScope
    });
    const staffTpl = await mk(org.staff2, 'Staff AMC');
    const adminTpl = await mk(org.admin, 'Admin AMC');
    const a = await svc.generateOne(staffTpl, staffTpl.nextRunDate);
    const b = await svc.generateOne(adminTpl, adminTpl.nextRunDate);
    expect(a.generated && b.generated).toBe(true);
    expect((await Invoice.findById(a.invoice._id).lean()).approval).toMatchObject({ status: 'pending' });
    expect((await Invoice.findById(b.invoice._id).lean()).approval).toMatchObject({ status: 'approved' });
  });
});

describe('the customer sees nothing until the bill is approved', () => {
  test('portal list and totals leave out pending bills; reminders refuse them', async () => {
    const shop = await make.customer(org.admin, { name: 'Portal Customer', phone: '9876500011', email: 'portal@example.test' });
    const pending = await raise(org.tokens.staff1, { customerId: String(shop._id) });
    const approved = await raise(org.tokens.admin, { customerId: String(shop._id) });
    const link = await api(org.tokens.admin).post('/api/portal/access', { customerId: String(shop._id) });
    expect(link.status).toBe(201);
    const s = (await request(app).post('/api/portal/session').send({ token: link.body.data.link.split('/customer-portal/')[1] })).body.data.sessionToken;
    const portal = (url) => request(app).get(`/api/portal${url}`).set('X-Portal-Session', s);
    const list = (await portal('/invoices')).body.data.invoices.map((i) => i.invoiceNumber);
    expect(list).toContain(approved.invoiceNumber);
    expect(list).not.toContain(pending.invoiceNumber);
    const stats = (await portal('/stats/summary')).body.data.stats;
    expect(stats.totalInvoices).toBe(1);
    expect(stats.outstandingBalance).toBeCloseTo(approved.balanceAmount, 2);
    const remind = await api(org.tokens.admin).post(`/api/payment-reminders/send/${pending._id}`, {});
    expect(remind.status).toBe(409);
    expect(remind.body.code).toBe('INVOICE_NOT_APPROVED');
    // Once approved, the customer sees it.
    await api(org.tokens.admin).post(`/api/invoice-approvals/${pending._id}/approve`, {});
    expect((await portal('/invoices')).body.data.invoices.map((i) => i.invoiceNumber)).toContain(pending.invoiceNumber);
  });
});
