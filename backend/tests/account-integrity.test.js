/** Opening balance validation, orphaned account references, sequential receipt numbers. */
const request = require('supertest');
const app = require('../src/app');
const Payment = require('../src/models/Payment');
const PaymentAccount = require('../src/models/PaymentAccount');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let cust;
const api = (m, u, b, t = org.tokens.admin) => request(app)[m](u).set(auth(t)).send(b);
beforeAll(async () => { await connectTestDb('acctint'); org = await createOrg('ai'); cust = await make.customer(org.admin, { name: 'Receipt Client' }); });
afterAll(disconnectTestDb);

test('a negative opening balance is a field-level 400, not a server error; edits follow the same rule', async () => {
  const bad = await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Shop Counter Cash', openingBalance: -500 });
  expect(bad.status).toBe(400);
  expect(bad.body.errors[0]).toMatchObject({ path: 'openingBalance' });
  expect(bad.body.errors[0].msg).toMatch(/negative/i);
  const ok = await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Shop Counter Cash', openingBalance: 500 });
  expect(ok.status).toBe(201);
  const edit = await api('put', `/api/payment-accounts/${ok.body.data.account._id}`, { openingBalance: -1 });
  expect(edit.status).toBe(400);
  expect(edit.body.errors[0].path).toBe('openingBalance');
});

test('receipt numbers are sequential per business, distinct from the internal id, and unique under concurrency', async () => {
  const till = (await PaymentAccount.findOne({ nickname: 'Shop Counter Cash' }).lean())._id;
  const body = (n) => ({ customerId: String(cust._id), amount: 10 + n, paymentMethod: 'cash', status: 'completed', paymentAccountId: String(till) });
  const results = await Promise.all(Array.from({ length: 8 }, (_, i) => api('post', '/api/payments', body(i))));
  results.forEach((r) => expect(r.status).toBe(201));
  const numbers = results.map((r) => r.body.data.payment.receiptNumber);
  numbers.forEach((n) => expect(n).toMatch(/^RCT-\d{4}-\d{4}$/));
  expect(new Set(numbers).size).toBe(8);
  const seq = numbers.map((n) => Number(n.slice(-4))).sort((a, b) => a - b);
  expect(seq).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  expect(results[0].body.data.payment.paymentId).not.toBe(numbers[0]);
  // The prefix is configurable; another business has its own series.
  expect((await api('put', '/api/document-numbering', { receipt: { prefix: 'REC/', reset: 'monthly' } })).status).toBe(200);
  const next = await api('post', '/api/payments', body(9));
  expect(next.body.data.payment.receiptNumber).toMatch(/^REC\/\d{6}-0001$/);
  const other = await createOrg('aio');
  const oc = await make.customer(other.admin);
  const theirs = await api('post', '/api/payments', { customerId: String(oc._id), amount: 5, paymentMethod: 'cash', status: 'completed' }, other.tokens.admin);
  expect(theirs.body.data.payment.receiptNumber).toMatch(/-0001$/);
});

test('reconciliation reports payments pointing at a missing account and never deletes or fabricates anything', async () => {
  const acct = (await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Temp Till', openingBalance: 0 })).body.data.account;
  const p = await api('post', '/api/payments', { customerId: String(cust._id), amount: 100, paymentMethod: 'cash', status: 'completed', paymentAccountId: acct._id });
  expect(p.status).toBe(201);
  // Simulate the orphan: remove the account behind the system's back.
  await PaymentAccount.deleteOne({ _id: acct._id });
  const before = await Payment.countDocuments();
  const rep = await api('get', '/api/reconciliation?checks=account_references');
  expect(rep.status).toBe(200);
  const f = rep.body.data.checks.account_references.findings;
  expect(f.map((x) => x.code)).toContain('ACCOUNT_MISSING');
  expect(f.find((x) => x.entityType === 'payment').found.amount).toBe(100);
  expect(await Payment.countDocuments()).toBe(before);
  // New postings to a nonexistent account are refused.
  const ghost = await api('post', '/api/payments', { customerId: String(cust._id), amount: 5, paymentMethod: 'cash', status: 'completed', paymentAccountId: acct._id });
  expect(ghost.status).toBe(404);
});
