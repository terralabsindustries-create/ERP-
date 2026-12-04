/** Invoice due date = invoice date + the customer's payment terms (never a job/delivery date). */
const request = require('supertest');
const app = require('../src/app');
const Customer = require('../src/models/Customer');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');
const terms = require('../src/utils/paymentTerms');

let org;
const post = (body) => request(app).post('/api/invoices').set(auth(org.tokens.admin)).send(body);
const line = { itemName: 'Cards', quantity: 1, unit: 'pieces', unitPrice: 100, gstRate: 18 };
beforeAll(async () => { await connectTestDb('terms'); org = await createOrg('pt'); });
afterAll(disconnectTestDb);

test('terms resolution: invoice > customer > business default > 30', () => {
  expect(terms.resolveTerms({ requested: 'Net 7', customer: { paymentTermsDays: 45 } })).toMatchObject({ days: 7, source: 'invoice' });
  expect(terms.resolveTerms({ customer: { paymentTermsDays: 45 } })).toMatchObject({ days: 45, label: 'Net 45', source: 'customer' });
  expect(terms.resolveTerms({ customer: {}, settings: { defaultPaymentTermsDays: 15 } })).toMatchObject({ days: 15, source: 'business' });
  expect(terms.resolveTerms({})).toMatchObject({ days: 30, label: 'Net 30' });
  expect(terms.resolveTerms({ customer: { paymentTermsDays: 0 } })).toMatchObject({ days: 0, label: 'Due on receipt' });
});

test('due date comes from the customer\'s terms and matches the displayed terms; an override is recorded', async () => {
  const c = await make.customer(org.admin, { name: 'Net45 Client' });
  await Customer.updateOne({ _id: c._id }, { $set: { paymentTermsDays: 45 } });
  const r = await post({ customerId: String(c._id), invoiceDate: '2026-11-10', items: [line], status: 'draft' });
  expect(r.status).toBe(201);
  const inv = r.body.data.invoice;
  expect(inv.dueDate.slice(0, 10)).toBe('2026-12-25');
  expect(inv.paymentTerms).toBe('Net 45');
  expect(inv.dueDateOverridden).toBe(false);
  // A typed date is honoured and flagged, and the label reflects it.
  const o = await post({ customerId: String(c._id), invoiceDate: '2026-11-10', dueDate: '2026-11-20', items: [line], status: 'draft' });
  expect(o.body.data.invoice).toMatchObject({ paymentTerms: 'Net 10', dueDateOverridden: true });
  expect(o.body.data.invoice.dueDate.slice(0, 10)).toBe('2026-11-20');
  // A customer with no terms gets the business default (30 days).
  const d = await make.customer(org.admin, { name: 'Default Client' });
  const x = await post({ customerId: String(d._id), invoiceDate: '2026-11-10', items: [line], status: 'draft' });
  expect(x.body.data.invoice.dueDate.slice(0, 10)).toBe('2026-12-10');
  expect(x.body.data.invoice.paymentTerms).toBe('Net 30');
});

test('customer payment terms are validated', async () => {
  const bad = await request(app).post('/api/customers').set(auth(org.tokens.admin)).send({ name: 'Bad Terms', phone: '9811111111', paymentTermsDays: 900 });
  expect(bad.status).toBe(400);
});
