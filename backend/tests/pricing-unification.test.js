/**
 * One pricing source: the migration of Pricing Master items into the product
 * master gives the same price as the old engine, never overwrites, never
 * changes existing documents, and documents price through the unified engine.
 */
const request = require('supertest');
const app = require('../src/app');
const Invoice = require('../src/models/Invoice');
const PriceItem = require('../src/models/PriceItem');
const ProductRate = require('../src/models/ProductRate');
const CustomerItemRate = require('../src/models/CustomerItemRate');
const legacy = require('../src/services/pricingService');
const unified = require('../src/services/unifiedPricing');
const { migratePriceItems } = require('../src/services/pricingMigration');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org; let cust; let cust2; let item;
const SLABS = [[1, 25], [11, 23], [50, 22], [100, 20], [500, 18]].map(([minQty, rate]) => ({ minQty, rate }));
const api = (m, u, b) => request(app)[m](u).set(auth(org.tokens.admin)).send(b);
const scopeUser = () => org.admin;

beforeAll(async () => {
  await connectTestDb('pricing_unify');
  org = await createOrg('pu');
  cust = await make.customer(org.admin, { name: 'Special Customer' });
  cust2 = await make.customer(org.admin, { name: 'Plain Customer' });
  item = await PriceItem.create({ type: 'digital', name: '13x19 Art Paper', hsnCode: '48101990', gstRate: 18, taxInclusive: true, slabs: SLABS, defaultRate: 30, unit: 'pieces', userId: org.admin._id, dataScope: org.dataScope });
  await CustomerItemRate.create({ customerId: cust._id, itemId: item._id, slabs: [{ minQty: 1, rate: 21 }, { minQty: 100, rate: 17 }], userId: org.admin._id, dataScope: org.dataScope });
});
afterAll(disconnectTestDb);

test('dry run changes nothing; the migration is additive and re-runnable', async () => {
  const dry = await migratePriceItems({ dryRun: true });
  expect(dry.migrated).toHaveLength(1);
  expect(await ProductRate.countDocuments()).toBe(0);
  const real = await migratePriceItems();
  expect(real.migrated).toHaveLength(1);
  expect(real.customerRules).toBe(1);
  expect(await ProductRate.countDocuments()).toBe(1);
  expect((await migratePriceItems()).skipped).toHaveLength(1); // idempotent
  expect(await PriceItem.countDocuments()).toBe(1);             // old data untouched
  expect(await CustomerItemRate.countDocuments()).toBe(1);
});

test('the unified engine reproduces the old engine for standard and customer-specific prices at slab edges', async () => {
  const product = await ProductRate.findOne({ legacyPriceItemId: item._id }).lean();
  const customerRate = await CustomerItemRate.findOne({ customerId: cust._id }).lean();
  for (const qty of [1, 10, 11, 49, 50, 99, 100, 499, 500, 1200]) {
    for (const c of [cust, cust2]) {
      const old = legacy.quote({ item, customerRate: String(c._id) === String(cust._id) ? customerRate : null, quantity: qty });
      const now = await unified.quoteProduct({ user: scopeUser(), productId: product._id, customerId: c._id, quantity: qty });
      expect({ qty, c: c.name, total: now.total, taxable: now.taxable, gst: now.gst }).toEqual({ qty, c: c.name, total: old.total, taxable: old.taxable, gst: old.gst });
    }
  }
});

test('precedence: override, customer, category, sales type, default; a rule without a rate for the quantity falls through', async () => {
  const p = await ProductRate.create({
    userId: org.admin._id, dataScope: org.dataScope, materialType: 'Flex', productName: 'Precedence Flex', unit: 'pieces', gstRate: 0, rules: [
      { slabs: [{ from: 1, to: null, exclusiveRate: 10, inclusiveRate: 10 }] },
      { salesType: 'Wholesale', slabs: [{ from: 1, to: null, exclusiveRate: 9, inclusiveRate: 9 }] },
      { partyType: 'Business', slabs: [{ from: 1, to: null, exclusiveRate: 8, inclusiveRate: 8 }] },
      { customerId: cust._id, slabs: [{ from: 50, to: null, exclusiveRate: 6, inclusiveRate: 6 }], belowFirstSlab: 'refuse' }
    ]
  });
  const q = (extra) => unified.quoteProduct({ user: scopeUser(), productId: p._id, quantity: 100, ...extra });
  expect((await q({ customerId: cust._id })).rate).toBe(6);                       // customer rule
  expect((await q({ customerId: cust._id, quantity: 10, partyType: 'Business' })).rate).toBe(8);   // customer rule has no rate at 10 → category
  expect((await q({ customerId: cust2._id, partyType: 'Business', salesType: 'Wholesale' })).rate).toBe(8); // category beats sales type
  expect((await q({ customerId: cust2._id, salesType: 'Wholesale' })).rate).toBe(9);
  expect((await q({ customerId: cust2._id })).rate).toBe(10);
  const ov = await q({ customerId: cust._id, override: { rate: 5, reason: 'Goodwill' } });
  expect(ov.rate).toBe(5);
  expect(ov.source).toBe('manual_override');
});

test('square-foot pricing in inches and minimum billing work in the unified engine', async () => {
  const p = await ProductRate.create({
    userId: org.admin._id, dataScope: org.dataScope, materialType: 'Flex', productName: 'Sqft Flex', unit: 'sqft', gstRate: 18,
    rules: [{ minimumAmount: 100, slabs: [{ from: 0, to: null, exclusiveRate: 12, inclusiveRate: 14.16 }] }]
  });
  const big = await unified.quoteProduct({ user: scopeUser(), productId: p._id, quantity: 2, length: 48, width: 36, dimUnit: 'in' }); // 12 sqft each → 24 sqft
  expect(big.area.total).toBe(24);
  expect(big.taxable).toBe(288);
  const small = await unified.quoteProduct({ user: scopeUser(), productId: p._id, quantity: 1, length: 12, width: 12, dimUnit: 'in' }); // 1 sqft → minimum ₹100
  expect(small.taxable).toBe(100);
  expect(small.adjustments.map((a) => a.type)).toContain('minimum_amount');
});

test('an invoice line naming a migrated item prices through the unified engine, keeps its snapshot, and old invoices do not change', async () => {
  const before = await make.invoice(org.admin, cust2, { lines: [{ amount: 250, rate: 0 }] });
  const r = await api('post', '/api/invoices', { customerId: String(cust2._id), status: 'draft', items: [{ itemName: 'Art paper', quantity: 100, unitPrice: 1, priceItemId: String(item._id) }] });
  expect(r.status).toBe(201);
  const line = r.body.data.invoice.items[0];
  expect(line.pricingSnapshot.engine).toBe('product-rate');
  expect(line.pricingSnapshot.source).toBe('standard_rate');
  expect(line.totalAmount).toBeCloseTo(100 * 20 / 1.18, 1);
  // Changing the master later does not move the stored invoice.
  const product = await ProductRate.findOne({ legacyPriceItemId: item._id });
  product.rules[0].slabs.forEach((s) => { s.exclusiveRate *= 2; s.inclusiveRate *= 2; });
  await product.save();
  const stored = await Invoice.findById(r.body.data.invoice._id).lean();
  expect(stored.items[0].totalAmount).toBe(line.totalAmount);
  expect((await Invoice.findById(before._id).lean()).totalAmount).toBe(250);
});

test('a name clash is reported and nothing is overwritten', async () => {
  await PriceItem.create({ type: 'flex', name: 'Precedence Flex', gstRate: 18, defaultRate: 9, userId: org.admin._id, dataScope: org.dataScope });
  const r = await migratePriceItems();
  expect(r.conflicts.map((c) => c.item)).toContain('Precedence Flex');
  expect((await ProductRate.find({ productName: 'Precedence Flex' }).lean())).toHaveLength(1);
});

test('the product quote endpoint is open to sales screens, applies customer pricing, and gates overrides', async () => {
  const product = await ProductRate.findOne({ legacyPriceItemId: item._id }).lean();
  const r = await api('post', '/api/product-rates/quote', { productId: String(product._id), customerId: String(cust._id), quantity: 100 });
  expect(r.status).toBe(200);
  expect(r.body.data.source).toBe('customer_rate');
  const noReason = await api('post', '/api/product-rates/quote', { productId: String(product._id), quantity: 10, override: { rate: 1 } });
  expect(noReason.status).toBe(400);
  const none = await api('post', '/api/product-rates/quote', { productId: String(product._id), quantity: 0 });
  expect(none.status).toBeGreaterThanOrEqual(400);
});
