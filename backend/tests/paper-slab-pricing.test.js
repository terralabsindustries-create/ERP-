/**
 * Paper / sheet / sticker pricing and stock, through the real routes.
 *
 * The slab boundaries and prices below are test data chosen here; nothing in the
 * product hardcodes any of them. The rules under test:
 *
 *  - a product (Product Rates) carries its own GSM / paper type and its own quantity
 *    slabs, and is linked to the stock item it sells (one active product per stock item);
 *  - quoting a stock item at a quantity picks that product's slab, customer rules first;
 *    a stock item without a product falls back to its flat selling price, then (flagged)
 *    to its purchase price; quantity on hand, purchase price, selling price and slab
 *    rates are four separate things and quoting changes none of them;
 *  - quotations, jobs and invoices that name a product price the line on the server;
 *    a rate typed in the browser for such a line is ignored;
 *  - receiving 1,000 sheets and invoicing 10 uses the 10-sheet rate and takes exactly
 *    10 from stock; a job ticket's paper does not take stock (the invoice does);
 *  - later rate changes never re-price a saved document.
 */
const request = require('supertest');
const app = require('../src/app');
const Inventory = require('../src/models/Inventory');
const InventoryMovement = require('../src/models/InventoryMovement');
const Invoice = require('../src/models/Invoice');
const ProductRate = require('../src/models/ProductRate');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org; let other; let cust; let vipCust;
const api = (m, url, body, token = org.tokens.admin) => request(app)[m](url).set(auth(token)).send(body);
const slabs = (...s) => s.map(([from, to, exclusiveRate]) => ({ from, to, exclusiveRate }));
const validUntil = () => new Date(Date.now() + 864e5).toISOString();

// A paper product with its own slabs, linked to a stock item of `sheets`.
async function paper({ name, gsm, qty = 1000, unitCost = 4, sellingPrice = 9, tiers, rules, gstRate = 12, org: o = org, user = o.admin }) {
  const stock = await make.stockItem(user, { name, unit: 'sheets', quantity: qty, unitCost, sellingPrice, gstRate });
  const res = await api('post', '/api/product-rates', {
    materialType: 'Paper', productName: name, unit: 'sheets', gstRate, paperType: 'Art Paper', gsm, inventoryItemId: String(stock._id),
    rules: rules || [{ slabs: slabs(...tiers) }]
  }, o.tokens.admin);
  expect(res.status).toBe(201);
  return { stock, product: res.body.data.product };
}
const quote = (stock, quantity, extra = {}) => api('post', '/api/inventory/quote', { inventoryId: String(stock._id), quantity, ...extra });

beforeAll(async () => {
  await connectTestDb('paper_slab');
  await Invoice.init(); await ProductRate.init();
  org = await createOrg('slab'); other = await createOrg('slabx');
  cust = await make.customer(org.admin, { name: 'Regular Press' });
  vipCust = await make.customer(org.admin, { name: 'Vip Press' });
});
afterAll(disconnectTestDb);

describe('product master keeps paper attributes and the stock link', () => {
  test('GSM, paper type and the stock link are stored, listed, and survive an edit that omits them', async () => {
    const { stock, product } = await paper({ name: 'Matt 170', gsm: 170, tiers: [[1, 99, 5], [100, null, 4]] });
    expect(product).toMatchObject({ gsm: 170, paperType: 'Art Paper', inventoryItemId: String(stock._id) });
    const list = await api('get', '/api/product-rates?search=Matt 170');
    expect(list.body.data.products[0]).toMatchObject({ gsm: 170, inventoryItemId: String(stock._id) });
    const put = await api('put', `/api/product-rates/${product._id}`, { materialType: 'Paper', productName: 'Matt 170', unit: 'sheets', gstRate: 12, rules: product.rules });
    expect(put.status).toBe(200);
    expect(put.body.data.product).toMatchObject({ gsm: 170, inventoryItemId: String(stock._id) });
  });

  test('one stock item has one active product; another business\'s stock cannot be linked', async () => {
    const { stock, product } = await paper({ name: 'Glossy 130', gsm: 130, tiers: [[1, null, 3]] });
    const dup = await api('post', '/api/product-rates', { materialType: 'Paper', productName: 'Glossy 130 b', unit: 'sheets', inventoryItemId: String(stock._id), rules: [{ slabs: slabs([1, null, 2]) }] });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('STOCK_ITEM_ALREADY_LINKED');
    // After the first product is deactivated the link is free again.
    await api('delete', `/api/product-rates/${product._id}`);
    expect((await api('post', '/api/product-rates', { materialType: 'Paper', productName: 'Glossy 130 c', unit: 'sheets', inventoryItemId: String(stock._id), rules: [{ slabs: slabs([1, null, 2]) }] })).status).toBe(201);
    const foreign = await make.stockItem(other.admin, { unit: 'sheets' });
    expect((await api('post', '/api/product-rates', { materialType: 'Paper', productName: 'Foreign', unit: 'sheets', inventoryItemId: String(foreign._id), rules: [{ slabs: slabs([1, null, 2]) }] })).status).toBe(404);
  });
});

describe('quoting a stock item at a quantity', () => {
  test('each paper uses its own slabs; the rate follows the quantity', async () => {
    const a = await paper({ name: 'Art 190', gsm: 190, tiers: [[1, 49, 8], [50, 499, 7], [500, null, 6]] });
    const b = await paper({ name: 'Art 300', gsm: 300, tiers: [[1, 49, 14], [50, null, 12]] });
    const rate = async (p, q) => (await quote(p.stock, q)).body.data;
    expect(await rate(a, 10)).toMatchObject({ rate: 8, source: 'standard_rate', productRateId: String(a.product._id) });
    expect((await rate(a, 50)).rate).toBe(7);
    expect((await rate(a, 500)).rate).toBe(6);
    expect((await rate(b, 10)).rate).toBe(14);
    expect((await rate(b, 50)).rate).toBe(12);
    // GST on top of the exclusive slab rate: 10 × 8 = 80, 12% = 9.60
    expect(await rate(a, 10)).toMatchObject({ taxable: 80, gst: 9.6, total: 89.6, gstRate: 12 });
  });

  test('a customer-specific rule wins for that customer only', async () => {
    const p = await paper({ name: 'Art 220', gsm: 220, tiers: [], rules: [{ slabs: slabs([1, null, 10]) }, { customerId: String(vipCust._id), slabs: slabs([1, 99, 8], [100, null, 7]) }] });
    expect((await quote(p.stock, 10, { customerId: String(cust._id) })).body.data.rate).toBe(10);
    const vip = (await quote(p.stock, 10, { customerId: String(vipCust._id) })).body.data;
    expect(vip.rate).toBe(8);
    expect(vip.source).toBe('customer_rate');
    expect((await quote(p.stock, 100, { customerId: String(vipCust._id) })).body.data.rate).toBe(7);
  });

  test('a stock item without a product uses its flat selling price, not its purchase price', async () => {
    const stock = await make.stockItem(org.admin, { name: 'Sticker sheet', unit: 'sheets', quantity: 500, unitCost: 2, sellingPrice: 5, gstRate: 18 });
    expect((await quote(stock, 3)).body.data).toMatchObject({ rate: 5, source: 'stock_selling_price', productRateId: null, gstRate: 18, taxable: 15 });
  });

  test('with no selling price it falls back to the purchase price and says so', async () => {
    const stock = await make.stockItem(org.admin, { name: 'Unpriced board', unit: 'sheets', quantity: 50, unitCost: 7 });
    const q = (await quote(stock, 2)).body.data;
    expect(q).toMatchObject({ rate: 7, source: 'stock_purchase_cost' });
    expect(q.warnings.map((w) => w.code)).toContain('NO_SELLING_PRICE');
  });

  test('a quantity the linked product has no rate for is refused, not priced at something else', async () => {
    const p = await paper({ name: 'Min order board', gsm: 400, tiers: [], rules: [{ belowFirstSlab: 'refuse', slabs: slabs([100, null, 6]) }] });
    const res = await quote(p.stock, 10);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('NO_RATE_FOR_QUANTITY');
  });

  test('bad input, other business\'s stock, and inactive stock are refused', async () => {
    const p = await paper({ name: 'Bad input', gsm: 100, tiers: [[1, null, 2]] });
    expect((await quote(p.stock, 0)).status).toBe(400);
    expect((await quote(p.stock, 'abc')).status).toBe(400);
    expect((await api('post', '/api/inventory/quote', { quantity: 1 })).status).toBe(400);
    expect((await api('post', '/api/inventory/quote', { inventoryId: String(p.stock._id), quantity: 1 }, other.tokens.admin)).status).toBe(404);
    await Inventory.updateOne({ _id: p.stock._id }, { status: 'inactive' });
    expect((await quote(p.stock, 1)).status).toBe(409);
  });

  test('quoting changes no stock, purchase price or selling price', async () => {
    const p = await paper({ name: 'Untouched', gsm: 150, qty: 80, unitCost: 3, sellingPrice: 6, tiers: [[1, null, 5]] });
    await quote(p.stock, 20);
    expect(await Inventory.findById(p.stock._id)).toMatchObject({ quantity: 80, unitCost: 3, sellingPrice: 6 });
    expect(await InventoryMovement.countDocuments({ inventoryItem: p.stock._id })).toBe(0);
  });
});

describe('documents price the line on the server', () => {
  test('receive 1,000 sheets, invoice 10: slab rate, GST, and exactly 10 leave stock', async () => {
    const p = await paper({ name: 'Invoice paper', gsm: 170, qty: 1000, unitCost: 4, sellingPrice: 9, gstRate: 12, tiers: [[1, 49, 8], [50, null, 6]] });
    const res = await api('post', '/api/invoices', {
      customerId: String(cust._id), status: 'sent',
      // the browser's number (999) must not win for a product line
      items: [{ itemName: p.stock.name, quantity: 10, unitPrice: 999, gstRate: 12, unit: 'sheets', productRateId: String(p.product._id) }]
    });
    expect(res.status).toBe(201);
    const line = res.body.data.invoice.items[0];
    expect(line).toMatchObject({ itemName: 'Invoice paper', quantity: 10, unitPrice: 8, totalAmount: 80 });
    expect(line.pricingSnapshot).toMatchObject({ rateUsed: 8, quantity: 10, itemId: String(p.product._id) });
    expect(res.body.data.invoice.totalAmount).toBeCloseTo(89.6, 2);

    const after = await Inventory.findById(p.stock._id);
    expect(after).toMatchObject({ quantity: 990, unitCost: 4, sellingPrice: 9 });
    const mv = await InventoryMovement.findOne({ inventoryItem: p.stock._id, movementType: 'sale' }).lean();
    expect(mv).toMatchObject({ quantity: 10, previousQuantity: 1000, newQuantity: 990 });
  });

  test('50 sheets of the same paper take the 50-sheet slab', async () => {
    const p = await paper({ name: 'Invoice paper 2', gsm: 170, tiers: [[1, 49, 8], [50, null, 6]] });
    const res = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'sent', items: [{ itemName: p.stock.name, quantity: 50, unitPrice: 1, gstRate: 12, unit: 'sheets', productRateId: String(p.product._id) }] });
    expect(res.body.data.invoice.items[0]).toMatchObject({ unitPrice: 6, totalAmount: 300 });
    expect((await Inventory.findById(p.stock._id)).quantity).toBe(950);
  });

  test('selling more than is in stock is refused and nothing moves', async () => {
    const p = await paper({ name: 'Short paper', gsm: 130, qty: 5, tiers: [[1, null, 8]] });
    const res = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'sent', items: [{ itemName: p.stock.name, quantity: 10, unitPrice: 8, gstRate: 12, unit: 'sheets', productRateId: String(p.product._id) }] });
    expect(res.status).toBe(400);
    expect((await Inventory.findById(p.stock._id)).quantity).toBe(5);
    expect(await InventoryMovement.countDocuments({ inventoryItem: p.stock._id })).toBe(0);
  });

  test('a rate typed on a line without a product is kept as typed (existing behaviour)', async () => {
    const stock = await make.stockItem(org.admin, { name: 'Typed rate paper', unit: 'sheets', quantity: 100, unitCost: 2, sellingPrice: 6, gstRate: 12 });
    const res = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'sent', items: [{ itemName: stock.name, quantity: 4, unitPrice: 5.5, gstRate: 12, unit: 'sheets' }] });
    expect(res.body.data.invoice.items[0]).toMatchObject({ unitPrice: 5.5, totalAmount: 22 });
    expect((await Inventory.findById(stock._id)).quantity).toBe(96);
  });

  test('a later rate change does not re-price a saved invoice; editing it keeps the saved rate', async () => {
    const p = await paper({ name: 'Snapshot paper', gsm: 190, tiers: [[1, null, 8]] });
    const created = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [{ itemName: p.stock.name, quantity: 10, unitPrice: 8, gstRate: 12, unit: 'sheets', productRateId: String(p.product._id) }] });
    const invoice = created.body.data.invoice;
    const put = await api('put', `/api/product-rates/${p.product._id}`, { materialType: 'Paper', productName: p.product.productName, unit: 'sheets', gstRate: 12, rules: [{ slabs: slabs([1, null, 20]) }] });
    expect(put.status).toBe(200);
    const again = (await api('get', `/api/invoices/${invoice._id}`)).body.data.invoice;
    expect(again.items[0].unitPrice).toBe(8);
    const edited = await api('put', `/api/invoices/${invoice._id}`, { items: [{ itemName: p.stock.name, quantity: 10, unitPrice: 8, gstRate: 12, unit: 'sheets', productRateId: String(p.product._id) }], notes: 'edited' });
    expect(edited.status).toBe(200);
    expect(edited.body.data.invoice.items[0].unitPrice).toBe(8);
    // New documents use the new rate.
    expect((await quote(p.stock, 10)).body.data.rate).toBe(20);
  });

  test('quotations price a product line from its slabs', async () => {
    const p = await paper({ name: 'Quote paper', gsm: 220, tiers: [[1, 99, 9], [100, null, 7]] });
    const q = await api('post', '/api/quotations', { customer_id: String(cust._id), valid_until: validUntil(), items: [{ item_name: p.stock.name, quantity: 120, unit_price: 1, tax_rate: 12, unit: 'sheets', productRateId: String(p.product._id) }] });
    expect(q.status).toBe(201);
    const item = (q.body.data.quotation || q.body.data).items[0];
    expect(item.unit_price).toBe(7);
    expect(item.pricing_snapshot).toMatchObject({ rateUsed: 7, quantity: 120 });
    expect((await Inventory.findById(p.stock._id)).quantity).toBe(1000); // a quotation reserves nothing
  });

  test('a job ticket prices its paper line on the server and takes no stock; the invoice does', async () => {
    const p = await paper({ name: 'Job paper', gsm: 300, qty: 1000, tiers: [[1, 99, 12], [100, null, 10]] });
    const job = await api('post', '/api/jobs', {
      title: 'Brochures', customerId: String(cust._id), printSpecs: { paperType: p.stock.name, sheets: 250 },
      items: [{ itemName: p.stock.name, quantity: 250, unitPrice: 1, gstRate: 12, unit: 'sheets', itemType: 'Numbers', productRateId: String(p.product._id) }]
    });
    expect(job.status).toBe(201);
    expect(job.body.data.job.items[0]).toMatchObject({ unitPrice: 10, itemTotal: 2800 }); // 250 × 10 + 12%
    expect(job.body.data.job.items[0].pricingSnapshot).toMatchObject({ rateUsed: 10, quantity: 250 });
    expect((await Inventory.findById(p.stock._id)).quantity).toBe(1000);

    const inv = await api('post', '/api/invoices', { customerId: String(cust._id), jobId: job.body.data.job._id, status: 'sent', items: [{ itemName: p.stock.name, quantity: 250, unitPrice: 10, gstRate: 12, unit: 'sheets', productRateId: String(p.product._id) }] });
    expect(inv.status).toBe(201);
    expect((await Inventory.findById(p.stock._id)).quantity).toBe(750);
  });

  test('a job line naming a product from another business is refused', async () => {
    const foreign = await paper({ name: 'Foreign paper', gsm: 100, tiers: [[1, null, 3]], org: other });
    const res = await api('post', '/api/jobs', { title: 'X', customerId: String(cust._id), items: [{ itemName: 'Foreign paper', quantity: 5, unitPrice: 1, gstRate: 12, productRateId: String(foreign.product._id) }] });
    expect(res.status).toBe(404);
  });
});
