/**
 * The migration CLI as a release runs it: a fresh Node process (only the
 * runner loaded, not the app) applies every migration to a database holding
 * customers, invoices and payments. Guards against migrations that only work
 * when the whole app has already registered its models (003 failed this way).
 */
const { execFile } = require('child_process');
const path = require('path');
const mongoose = require('mongoose');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');

let dbName;
const BASE_URI = process.env.MONGODB_TEST_URI || 'mongodb://127.0.0.1:27017';
const cli = (...args) => new Promise((resolve) => {
  execFile(process.execPath, [path.join(__dirname, '../scripts/migrate.js'), ...args, '--uri', `${BASE_URI}/${dbName}`], { env: { PATH: process.env.PATH } }, (error, stdout, stderr) => resolve({ code: error ? error.code || 1 : 0, stdout, stderr }));
});

beforeAll(async () => {
  dbName = await connectTestDb('migrate_cli');
  const db = mongoose.connection.db;
  const scope = 'scope_cli';
  const userId = new mongoose.Types.ObjectId();
  const customerId = new mongoose.Types.ObjectId();
  const invoiceId = new mongoose.Types.ObjectId();
  await db.collection('customers').insertOne({ _id: customerId, name: 'Legacy Customer', dataScope: scope, userId, totalRevenue: 0 });
  await db.collection('invoices').insertOne({ _id: invoiceId, invoiceNumber: 'INV-OLD-1', customerId, status: 'sent', totalAmount: 1180, paidAmount: 500, balanceAmount: 680, paymentStatus: 'partial', items: [], dataScope: scope, userId, createdAt: new Date() });
  await db.collection('payments').insertOne({ paymentId: 'PAY-OLD-1', customerId, invoiceId, amount: 500, status: 'completed', paymentMethod: 'cash', allocations: [{ invoiceId, amount: 500 }], dataScope: scope, userId, createdAt: new Date() });
}, 30000);
afterAll(disconnectTestDb);

test('a fresh process applies every migration, and 006 records the legacy bill as approved', async () => {
  const plan = await cli('plan');
  expect(plan.code).toBe(0);
  const up = await cli('up');
  expect(up.stderr).toBe('');
  expect(up.code).toBe(0);
  // Progress lines ("UP   001-…") come first, then the JSON result.
  const json = (out) => JSON.parse(out.slice(out.indexOf('\n{') + 1));
  const result = json(up.stdout);
  expect(result.migrations.every((m) => m.status === 'applied')).toBe(true);
  const customer = await mongoose.connection.db.collection('customers').findOne({ name: 'Legacy Customer' });
  expect(customer.totalRevenue).toBe(1180); // 003 recomputed it
  const invoice = await mongoose.connection.db.collection('invoices').findOne({ invoiceNumber: 'INV-OLD-1' });
  expect(invoice.approval).toMatchObject({ status: 'approved', legacy: true });
  expect(invoice.paidAmount).toBe(500);
  const again = await cli('up');
  expect(json(again.stdout).migrations).toHaveLength(0);
}, 60000);
