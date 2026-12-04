/** Existing invalid GSTIN records: read-only audit, safe correction, no new bad records, history untouched. */
const request = require('supertest');
const app = require('../src/app');
const Customer = require('../src/models/Customer');
const Invoice = require('../src/models/Invoice');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let other;
const api = (m, u, b, t = org.tokens.admin) => request(app)[m](u).set(auth(t)).send(b);
beforeAll(async () => { await connectTestDb('gstinaudit'); org = await createOrg('ga'); other = await createOrg('gao'); });
afterAll(disconnectTestDb);

// Old data: written straight to the collection, as it was before validation existed.
const legacy = async (user, fields) => {
  const c = await make.customer(user, { name: fields.name });
  await Customer.collection.updateOne({ _id: c._id }, { $set: fields });
  return c;
};

test('audit lists bad GSTIN, check-digit and state-mismatch records without changing anything; other business excluded', async () => {
  const bad = await legacy(org.admin, { name: 'Bad Format', gstNumber: '29ABC', state: 'Karnataka' });
  const digit = await legacy(org.admin, { name: 'Bad Digit', gstNumber: '29AABCU9603R1ZX', state: 'Karnataka' });
  const mismatch = await legacy(org.admin, { name: 'Wrong State', gstNumber: '29AABCU9603R1ZJ', state: 'Kerala' });
  const good = await legacy(org.admin, { name: 'Fine', gstNumber: '29AABCU9603R1ZJ', state: 'Karnataka' });
  await legacy(other.admin, { name: 'Theirs', gstNumber: '99' });
  const r = await api('get', '/api/customers/gstin-audit');
  expect(r.status).toBe(200);
  const byName = Object.fromEntries(r.body.data.findings.map((f) => [f.name, f.code]));
  expect(byName['Bad Format']).toBe('GSTIN_INVALID');
  expect(byName['Bad Digit']).toBe('GSTIN_INVALID');
  expect(byName['Wrong State']).toBe('GSTIN_STATE_MISMATCH');
  expect(byName.Fine).toBeUndefined();
  expect(byName.Theirs).toBeUndefined();
  expect((await Customer.findById(bad._id).lean()).gstNumber).toBe('29ABC'); // untouched
  expect(String(good._id)).toBeTruthy(); expect(String(digit._id) + String(mismatch._id)).toBeTruthy();
});

test('correction needs a reason and a valid GSTIN, is audited, and leaves issued invoices alone', async () => {
  const c = await legacy(org.admin, { name: 'To Correct', gstNumber: '29ABC', state: 'Karnataka' });
  const inv = await make.invoice(org.admin, c, { customerGstNumber: '29ABC' });
  const noReason = await api('post', `/api/customers/${c._id}/correct-gstin`, { gstNumber: '29AABCU9603R1ZJ' });
  expect(noReason.status).toBe(400);
  expect(noReason.body.errors.map((e) => e.path)).toContain('reason');
  const invalid = await api('post', `/api/customers/${c._id}/correct-gstin`, { gstNumber: '29AABCU9603R1ZX', reason: 'typo fix' });
  expect(invalid.status).toBe(400);
  const ok = await api('post', `/api/customers/${c._id}/correct-gstin`, { gstNumber: '29AABCU9603R1ZJ', reason: 'Matched the registration certificate' });
  expect(ok.status).toBe(200);
  expect((await Customer.findById(c._id).lean()).gstNumber).toBe('29AABCU9603R1ZJ');
  expect((await Invoice.findById(inv._id).lean()).customerGstNumber).toBe('29ABC'); // history preserved
  expect((await api('post', `/api/customers/${c._id}/correct-gstin`, { gstNumber: '29AABCU9603R1ZJ', reason: 'x y z w v' }, other.tokens.admin)).status).toBe(404);
});

test('no new invalid GSTIN gets in by the API or by saving a changed record', async () => {
  const post = await api('post', '/api/customers', { name: 'New Bad', phone: '9822222222', gstNumber: '29AABCU9603R1ZX' });
  expect(post.status).toBe(400);
  const c = await legacy(org.admin, { name: 'Old Bad', gstNumber: '29ABC' });
  const doc = await Customer.findById(c._id);
  doc.notes = 'unrelated edit';
  await expect(doc.save()).resolves.toBeTruthy(); // an old record still saves when its GSTIN is not being changed
  doc.gstNumber = '27ZZZZZ';
  await expect(doc.save()).rejects.toThrow(/GSTIN/);
});
