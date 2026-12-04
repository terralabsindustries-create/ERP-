#!/usr/bin/env node
/**
 * Seeds the browser-test database (E2E_MONGODB_URI, default
 * mongodb://127.0.0.1:27017/terralabs_e2e) with one business and a login.
 * Drops that database first. Refuses any non-local URI and never reads
 * MONGODB_URI, so it cannot touch a real database.
 *
 *   login: e2e-admin@example.test / Passw0rd!
 */
process.env.NODE_ENV = 'test';
process.env.JWT_SECRET = process.env.JWT_SECRET || 'e2e-secret';
const mongoose = require('mongoose');
const uri = process.env.E2E_MONGODB_URI || 'mongodb://127.0.0.1:27017/terralabs_e2e';
if (!/^mongodb:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(uri)) { console.error('Refusing a non-local E2E database'); process.exit(1); }

(async () => {
  await mongoose.connect(uri);
  await mongoose.connection.dropDatabase();
  const { createOrg } = require('../tests/helpers/fixtures');
  const make = require('../tests/helpers/factories');
  const User = require('../src/models/User');
  const org = await createOrg('e2e');
  await User.updateOne({ _id: org.admin._id }, { $set: { email: 'e2e-admin@example.test', fullName: 'E2E Admin', companyName: 'E2E Printers' } });
  // A running paid plan, so the "Choose your plan" prompt does not cover the app.
  const svc = require('../src/services/subscriptionService');
  const SubscriptionPurchase = require('../src/models/SubscriptionPurchase');
  await SubscriptionPurchase.create({ workspaceKey: svc.workspaceKeyFor(org.admin), dataScope: org.dataScope, purchasedBy: org.admin._id, packId: 'm12', months: 12, amountPaise: 1, orderId: `order_e2e_${Date.now()}`, status: 'paid', paidAt: new Date(), settledAt: new Date(), settledVia: 'sync' });
  const customer = await make.customer(org.admin, { name: 'Seed Customer', phone: '9812345678' });
  await make.job(org.admin, customer, { title: 'Seed Job Ticket', estimatedCost: 5000 });
  await make.stockItem(org.admin, { name: 'Seed Paper', quantity: 100, unit: 'sheets', sellingPrice: 5 });
  await make.invoice(org.admin, customer, { lines: [{ amount: 1000, rate: 18 }] });
  // ---- end-to-end workflow data (carbon-end-to-end-remediation) --------------------------
  const Settings = require('../src/models/Settings');
  const settings = await Settings.getOrCreateSettings(org.admin._id);
  settings.gstNumber = '32AABCU9603R1ZW'; // Kerala business
  settings.companyAddress = { ...(settings.companyAddress?.toObject?.() || {}), state: 'Kerala' };
  await settings.save();
  const PaymentAccount = require('../src/models/PaymentAccount');
  await PaymentAccount.create({ kind: 'cash', nickname: 'Shop Counter Cash', nicknameKey: PaymentAccount.nicknameKey('Shop Counter Cash'), openingBalance: 0, openingDate: new Date(), userId: org.admin._id, dataScope: org.dataScope });
  await make.customer(org.admin, { name: 'Ravi Kumar', phone: '9845012345', customerType: 'Business', state: 'Karnataka', gstNumber: '29AABCU9603R1ZJ' });
  await make.customer(org.admin, { name: 'Kochi Press Club', phone: '9847012345', customerType: 'Agency', state: 'Kerala', gstNumber: '32AABCU9603R1ZW' });
  const ProductRate = require('../src/models/ProductRate');
  await ProductRate.create({ materialType: 'Offset Cards', productName: 'VC350M', productCode: 'VC350M', unit: 'pieces', gstRate: 18, hsnCode: '4911', rules: [{ slabs: [{ from: 1, to: 499, exclusiveRate: 4.5, inclusiveRate: 5.31, rateBasis: 'exclusive' }, { from: 500, to: null, exclusiveRate: 4.12, inclusiveRate: 4.8616, rateBasis: 'exclusive' }] }], isActive: true, userId: org.admin._id, dataScope: org.dataScope });
  // Data the sales-order browser spec (client/e2e/sales-orders.spec.ts) works on.
  const annie = await make.customer(org.admin, { name: 'Agency Annie', phone: '9812300002', customerType: 'Agency' });
  await ProductRate.create({ materialType: 'Flex', productName: 'Star Flex 280gsm', productCode: 'FLX280', unit: 'pieces', gstRate: 18, isActive: true, userId: org.admin._id, dataScope: org.dataScope,
    rules: [
      { slabs: [{ from: 1, to: 100, exclusiveRate: 15, inclusiveRate: 17.7, rateBasis: 'exclusive' }, { from: 101, to: 500, exclusiveRate: 12, inclusiveRate: 14.16, rateBasis: 'exclusive' }, { from: 501, to: null, exclusiveRate: 10, inclusiveRate: 11.8, rateBasis: 'exclusive' }] },
      { partyType: 'Agency', slabs: [{ from: 1, to: null, exclusiveRate: 8, inclusiveRate: 9.44, rateBasis: 'exclusive' }] }
    ] });
  await ProductRate.create({ materialType: 'Vinyl', productName: 'Agency Only Vinyl', productCode: 'VNL1', unit: 'pieces', gstRate: 18, isActive: true, userId: org.admin._id, dataScope: org.dataScope,
    rules: [{ partyType: 'Agency', slabs: [{ from: 1, to: null, exclusiveRate: 5, inclusiveRate: 5.9, rateBasis: 'exclusive' }] }] });
  void annie;
  console.log(`E2E database ready: ${uri}`);
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
