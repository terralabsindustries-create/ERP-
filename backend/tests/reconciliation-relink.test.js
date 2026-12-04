/** Account re-link (never deletes/creates), review notes, audit trail, GSTIN history, customer view counts. */
const request = require('supertest');
const app = require('../src/app');
const Payment = require('../src/models/Payment');
const PaymentAccount = require('../src/models/PaymentAccount');
const AccountTransaction = require('../src/models/AccountTransaction');
const Customer = require('../src/models/Customer');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org; let other; let cust;
const api = (m, u, b, t = org.tokens.admin) => request(app)[m](u).set(auth(t)).send(b);
beforeAll(async () => { await connectTestDb('relink'); org = await createOrg('rl', { staffPermissions: ['Accounts', 'Reconciliation', 'Customers'] }); other = await createOrg('rlo'); cust = await make.customer(org.admin, { name: 'Link Client' }); });
afterAll(disconnectTestDb);

const orphan = async () => {
  const acct = (await api('post', '/api/payment-accounts', { kind: 'cash', nickname: `Till ${Math.random()}`, openingBalance: 0 })).body.data.account;
  const p = (await api('post', '/api/payments', { customerId: String(cust._id), amount: 75, paymentMethod: 'cash', status: 'completed', paymentAccountId: acct._id })).body.data.payment;
  await PaymentAccount.deleteOne({ _id: acct._id });
  return p;
};

test('relink: needs permission and a reason, same business, fitting method; changes only the link; audited', async () => {
  const p = await orphan();
  const good = (await api('post', '/api/payment-accounts', { kind: 'cash', nickname: `Good ${Math.random()}`, openingBalance: 0 })).body.data.account;
  const bank = (await api('post', '/api/payment-accounts', { kind: 'bank', nickname: `Bank ${Math.random()}`, openingBalance: 0 })).body.data.account;
  const theirs = (await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Theirs', openingBalance: 0 }, other.tokens.admin)).body.data.account;
  const body = (x) => ({ entityType: 'payment', entityId: p._id, accountId: good._id, reason: 'Till re-created', ...x });
  expect((await api('post', '/api/reconciliation/relink-account', body({ reason: 'x' }))).status).toBe(400);
  expect((await api('post', '/api/reconciliation/relink-account', body({ accountId: theirs._id }))).status).toBe(404);
  expect((await api('post', '/api/reconciliation/relink-account', body({ accountId: bank._id }))).status).toBe(400);
  expect((await api('post', '/api/reconciliation/relink-account', body(), org.tokens.staff1)).status).toBe(403);
  expect((await api('post', '/api/reconciliation/relink-account', body(), other.tokens.admin)).status).toBe(404);
  const count = await Payment.countDocuments(); const txn = await AccountTransaction.countDocuments();
  const ok = await api('post', '/api/reconciliation/relink-account', body());
  expect(ok.status).toBe(200);
  const after = await Payment.findById(p._id).lean();
  expect(String(after.paymentAccountId)).toBe(good._id);
  expect(after.amount).toBe(75);
  expect(await Payment.countDocuments()).toBe(count);
  expect(await AccountTransaction.countDocuments()).toBe(txn);
  expect((await api('post', '/api/reconciliation/relink-account', body())).status).toBe(409); // already valid
  const trail = (await api('get', '/api/reconciliation/audit-trail')).body.data.entries;
  expect(trail[0]).toMatchObject({ action: 'Account Link Corrected (Reconciliation)', reason: 'Till re-created' });
  expect((await api('get', '/api/reconciliation/audit-trail', undefined, other.tokens.admin)).body.data.entries).toHaveLength(0);
});

test('review note is audited and changes nothing', async () => {
  const p = await orphan();
  expect((await api('post', '/api/reconciliation/review-note', { entityType: 'payment', entityId: p._id, note: 'no' })).status).toBe(400);
  const before = await Payment.findById(p._id).lean();
  expect((await api('post', '/api/reconciliation/review-note', { entityType: 'payment', entityId: p._id, note: 'Checked with the owner' })).status).toBe(200);
  expect(await Payment.findById(p._id).lean()).toEqual(before);
});

test('GSTIN correction history is per customer and tenant-scoped', async () => {
  const c = await make.customer(org.admin, { name: 'History Client' });
  await Customer.collection.updateOne({ _id: c._id }, { $set: { gstNumber: '29ABC', state: 'Karnataka' } });
  expect((await api('post', `/api/customers/${c._id}/correct-gstin`, { gstNumber: '29AABCU9603R1ZJ', reason: 'Certificate checked' })).status).toBe(200);
  const h = await api('get', `/api/customers/${c._id}/gstin-history`);
  expect(h.status).toBe(200);
  expect(h.body.data.history[0]).toMatchObject({ before: { gstNumber: '29ABC' }, after: { gstNumber: '29AABCU9603R1ZJ' } });
  expect((await api('get', `/api/customers/${c._id}/gstin-history`, undefined, other.tokens.admin)).status).toBe(404);
});

test('customer view counts agree with the lists, including customers with no type', async () => {
  const o = await createOrg('rlc');
  const mk = (name, type) => Customer.collection.insertOne({ name, phone: '9000000000', ...(type && { customerType: type }), status: 'active', isActive: true, userId: o.admin._id, dataScope: o.dataScope, createdBy: o.admin._id, createdAt: new Date(), updatedAt: new Date() });
  await mk('B', 'Business'); await mk('C', 'Corporate'); await mk('I', 'Individual'); await mk('W', 'Walk-in'); await mk('A', 'Agency'); await mk('None');
  const sum = (await api('get', '/api/customers/stats/summary', undefined, o.tokens.admin)).body.data.counts;
  expect(sum).toMatchObject({ business: 2, individual: 2, walkin: 1, agency: 1, all: 6 });
  for (const v of ['business', 'individual', 'walkin', 'agency']) {
    const list = await api('get', `/api/customers?view=${v}&limit=50`, undefined, o.tokens.admin);
    expect(list.body.data.pagination.totalCustomers).toBe(sum[v]);
  }
  expect(sum.business + sum.individual + sum.walkin + sum.agency).toBe(sum.all); // nothing falls in two tabs or none
});

test('a manual ledger entry cannot reference a missing or other-business account', async () => {
  const entry = (accountId) => ({ transactionType: 'income', category: 'sales', amount: 10, description: 'x', paymentMethod: 'cash', transactionDate: new Date().toISOString().slice(0, 10), paymentAccountId: accountId });
  const ghost = '64b000000000000000000001';
  expect((await api('post', '/api/accounts/transactions', entry(ghost))).status).toBeGreaterThanOrEqual(400);
  const theirs = (await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Other Till', openingBalance: 0 }, other.tokens.admin)).body.data.account;
  expect((await api('post', '/api/accounts/transactions', entry(theirs._id))).status).toBeGreaterThanOrEqual(400);
  expect(await AccountTransaction.countDocuments({ paymentAccountId: theirs._id })).toBe(0);
});
