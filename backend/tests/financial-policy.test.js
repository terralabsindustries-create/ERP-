/** Overdraft policy, debit/credit opening balances, optional invoice round-off. */
const request = require('supertest');
const app = require('../src/app');
const Invoice = require('../src/models/Invoice');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
const api = (m, u, b) => request(app)[m](u).set(auth(org.tokens.admin)).send(b);
const spend = (account, amount, extra = {}) => api('post', '/api/accounts/transactions', {
  transactionType: 'expense', category: 'Office', description: 'Test spend', amount, paymentMethod: account.kind === 'cash' ? 'cash' : 'bank_transfer',
  accountType: account.kind === 'cash' ? 'cash' : 'bank', accountName: account.nickname, paymentAccountId: account._id, status: 'completed', ...extra
});
const balanceOf = async (id) => (await api('get', `/api/payment-accounts/${id}`)).body.data.account.balance;

beforeAll(async () => { await connectTestDb('finpolicy'); org = await createOrg('fp'); });
afterAll(disconnectTestDb);

test('a cash account can never go negative; spending up to the balance works', async () => {
  const cash = (await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Till', openingBalance: 100 })).body.data.account;
  const over = await spend(cash, 150);
  expect(over.status).toBe(409);
  expect(over.body.code).toBe('INSUFFICIENT_BALANCE');
  expect(over.body.message).toMatch(/cannot have a negative balance/);
  expect((await spend(cash, 100)).status).toBe(201);
  expect(await balanceOf(cash._id)).toBe(0);
});

test('a bank account overdraws only when enabled, within its limit; negative opening needs the same', async () => {
  const bank = (await api('post', '/api/payment-accounts', { kind: 'bank', nickname: 'HDFC', openingBalance: 100 })).body.data.account;
  expect((await spend(bank, 150)).status).toBe(409);                         // overdraft off
  expect((await api('put', `/api/payment-accounts/${bank._id}`, { allowOverdraft: true, overdraftLimit: 500 })).status).toBe(200);
  expect((await spend(bank, 550)).status).toBe(201);                         // 100 - 550 = -450, inside 500
  expect(await balanceOf(bank._id)).toBe(-450);
  const tooFar = await spend(bank, 100);                                     // -550, past the limit
  expect(tooFar.status).toBe(409);
  expect(tooFar.body.message).toMatch(/overdraft limit/);
  // Switching overdraft off while overdrawn is refused.
  const off = await api('put', `/api/payment-accounts/${bank._id}`, { allowOverdraft: false });
  expect(off.status).toBe(400);
  expect(off.body.errors[0].path).toBe('allowOverdraft');
  // Opening balances: negative needs a bank account with overdraft on, inside its limit.
  expect((await api('post', '/api/payment-accounts', { kind: 'bank', nickname: 'Odd1', openingBalance: -50 })).status).toBe(400);
  expect((await api('post', '/api/payment-accounts', { kind: 'cash', nickname: 'Odd2', openingBalance: -5, allowOverdraft: true })).status).toBe(400);
  expect((await api('post', '/api/payment-accounts', { kind: 'bank', nickname: 'Odd3', openingBalance: -800, allowOverdraft: true, overdraftLimit: 500 })).status).toBe(400);
  const ok = await api('post', '/api/payment-accounts', { kind: 'bank', nickname: 'Odd4', openingBalance: -300, allowOverdraft: true, overdraftLimit: 500 });
  expect(ok.status).toBe(201);
  expect(await balanceOf(ok.body.data.account._id)).toBe(-300);                // posted as a debit opening entry
});

test('round-off is off by default; when on, it is an explicit adjustment and taxable value and GST are untouched', async () => {
  const cust = await make.customer(org.admin, { name: 'Round Client' });
  const line = { itemName: 'Cards', quantity: 1, unit: 'pieces', unitPrice: 100.4, gstRate: 18 };
  const off = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line] });
  expect(off.body.data.invoice).toMatchObject({ totalAmount: 118.47, roundOffAmount: 0 });
  expect((await api('put', '/api/settings/business', { currency: 'INR', timezone: 'Asia/Kolkata', dateFormat: 'DD/MM/YYYY', timeFormat: '12', invoiceRoundOff: true })).status).toBe(200);
  const on = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line] });
  const inv = on.body.data.invoice;
  expect(inv.roundOffAmount).toBe(-0.47);
  expect(inv.totalAmount).toBe(118);
  expect(inv.taxableAmount).toBe(100.4);
  expect(inv.totalGstAmount).toBe(18.07);
  expect(inv.balanceAmount).toBe(118);
  // The earlier invoice is not changed by turning it on.
  expect((await Invoice.findById(off.body.data.invoice._id).lean()).totalAmount).toBe(118.47);
});
