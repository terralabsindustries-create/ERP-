/**
 * When stock moves, and what an unapproved sales order may do.
 *
 *  - A draft invoice never moves stock. Issuing it (Issue, send by email or WhatsApp) is the sale:
 *    stock leaves then, once, and the issue is refused (draft stays a draft) when there is not enough.
 *  - Cancelling an issued invoice puts its stock back; deleting a draft puts back nothing.
 *  - Saving an invoice never changes a stock item's purchase or selling price.
 *  - The database itself allows one active product per stock item.
 *  - A sales order that is pending approval cannot go into production or finish from any route:
 *    Jobs status, Jobs flow stage, the job edit form, or Sales Orders stages.
 */
const request = require('supertest');
const app = require('../src/app');
const Inventory = require('../src/models/Inventory');
const InventoryMovement = require('../src/models/InventoryMovement');
const Invoice = require('../src/models/Invoice');
const Job = require('../src/models/Job');
const ProductRate = require('../src/models/ProductRate');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org; let cust;
const api = (m, url, body) => request(app)[m](url).set(auth(org.tokens.admin)).send(body);
const qty = async (item) => (await Inventory.findById(item._id)).quantity;
const line = (item, quantity, extra = {}) => ({ itemName: item.name, quantity, unitPrice: 8, gstRate: 12, unit: 'sheets', ...extra });
const sheets = (extra = {}) => make.stockItem(org.admin, { unit: 'sheets', quantity: 100, unitCost: 4, sellingPrice: 9, ...extra });

beforeAll(async () => {
  await connectTestDb('stock_timing');
  await Invoice.init(); await ProductRate.init(); await Job.init();
  org = await createOrg('timing'); cust = await make.customer(org.admin);
});
afterAll(disconnectTestDb);

describe('stock moves when an invoice is issued, not when a draft is saved', () => {
  test('a draft takes nothing, even for more than is in stock; no movement is written', async () => {
    const paper = await sheets();
    const res = await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line(paper, 30)] });
    expect(res.status).toBe(201);
    expect(await qty(paper)).toBe(100);
    expect(await InventoryMovement.countDocuments({ inventoryItem: paper._id })).toBe(0);
    expect((await api('post', '/api/invoices', { customerId: String(cust._id), items: [line(paper, 5000)] })).status).toBe(201); // no status = draft
    expect(await qty(paper)).toBe(100);
  });

  test('issuing the draft takes the stock once, records it, and leaves cost and selling price alone', async () => {
    const paper = await sheets();
    const draft = (await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line(paper, 30)] })).body.data.invoice;
    const issued = await api('patch', `/api/invoices/${draft._id}/issue`);
    expect(issued.status).toBe(200);
    expect(await Inventory.findById(paper._id)).toMatchObject({ quantity: 70, unitCost: 4, sellingPrice: 9 });
    expect(await InventoryMovement.findOne({ inventoryItem: paper._id, movementType: 'sale' })).toMatchObject({ quantity: 30, previousQuantity: 100, newQuantity: 70 });
    // a second issue is refused and takes nothing more
    expect((await api('patch', `/api/invoices/${draft._id}/issue`)).status).toBe(409);
    expect(await qty(paper)).toBe(70);
  });

  test('issuing more than is in stock is refused with a clear message; the draft stays a draft and stock is untouched', async () => {
    const paper = await sheets({ quantity: 10 });
    const draft = (await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line(paper, 25)] })).body.data.invoice;
    const res = await api('patch', `/api/invoices/${draft._id}/issue`);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.body)).toMatch(/Insufficient stock/);
    expect((await Invoice.findById(draft._id)).status).toBe('draft');
    expect(await qty(paper)).toBe(10);
    // once stock is there it can be issued
    await Inventory.updateOne({ _id: paper._id }, { quantity: 30 });
    expect((await api('patch', `/api/invoices/${draft._id}/issue`)).status).toBe(200);
    expect(await qty(paper)).toBe(5);
  });

  test('a draft made before this rule, which already took its stock, is not charged twice when issued', async () => {
    const paper = await sheets();
    const draft = (await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line(paper, 20)] })).body.data.invoice;
    // what the old code left behind: stock taken and a sale movement for the draft
    await Inventory.updateOne({ _id: paper._id }, { quantity: 80 });
    await InventoryMovement.create({ inventoryItem: paper._id, itemName: paper.name, movementType: 'sale', quantity: 20, unit: 'sheets', unitCost: 4, totalCost: 80, previousQuantity: 100, newQuantity: 80, referenceType: 'invoice', referenceId: draft._id, referenceNumber: draft.invoiceNumber, reason: 'Invoice sale', userId: org.admin._id, dataScope: org.dataScope });
    expect((await api('patch', `/api/invoices/${draft._id}/issue`)).status).toBe(200);
    expect(await qty(paper)).toBe(80);
  });

  test('saving as Sent takes the stock at once and refuses an over-stock line', async () => {
    const paper = await sheets({ quantity: 50 });
    expect((await api('post', '/api/invoices', { customerId: String(cust._id), status: 'sent', items: [line(paper, 60)] })).status).toBe(400);
    expect(await qty(paper)).toBe(50);
    expect((await api('post', '/api/invoices', { customerId: String(cust._id), status: 'sent', items: [line(paper, 20)] })).status).toBe(201);
    expect(await qty(paper)).toBe(30);
  });

  test('cancelling an issued invoice puts the stock back; deleting a draft puts back nothing', async () => {
    const paper = await sheets();
    const sent = (await api('post', '/api/invoices', { customerId: String(cust._id), status: 'sent', items: [line(paper, 40)] })).body.data.invoice;
    expect(await qty(paper)).toBe(60);
    expect((await api('patch', `/api/invoices/${sent._id}/cancel`, { reason: 'test' })).status).toBe(200);
    expect(await qty(paper)).toBe(100);

    const draft = (await api('post', '/api/invoices', { customerId: String(cust._id), status: 'draft', items: [line(paper, 40)] })).body.data.invoice;
    expect((await api('delete', `/api/invoices/${draft._id}`)).status).toBe(200);
    expect(await qty(paper)).toBe(100); // not 140
  });

  test('a job ticket and a quotation never move stock; the job\'s invoice does, and refuses more than is there', async () => {
    const paper = await sheets({ quantity: 100 });
    const job = (await api('post', '/api/jobs', { title: 'Flyers', customerId: String(cust._id), printSpecs: { paperType: paper.name, sheets: 150 }, items: [line(paper, 150, { itemType: 'Numbers' })] })).body.data.job;
    expect(await qty(paper)).toBe(100);
    const q = await api('post', '/api/quotations', { customer_id: String(cust._id), valid_until: new Date(Date.now() + 864e5).toISOString(), items: [{ item_name: paper.name, quantity: 150, unit_price: 8, tax_rate: 12, unit: 'sheets' }] });
    expect(q.status).toBe(201);
    expect(await qty(paper)).toBe(100);
    const inv = await api('post', '/api/invoices', { customerId: String(cust._id), jobId: job._id, status: 'sent', items: [line(paper, 150)] });
    expect(inv.status).toBe(400);
    expect(await qty(paper)).toBe(100);
  });
});

describe('one active product per stock item, in the database too', () => {
  test('a second active product on the same stock item cannot be written, even around the route', async () => {
    const paper = await sheets();
    const base = { materialType: 'Paper', unit: 'sheets', userId: org.admin._id, dataScope: org.dataScope, inventoryItemId: paper._id, rules: [{ slabs: [{ from: 1, to: null, exclusiveRate: 5, inclusiveRate: 5.6 }] }] };
    await ProductRate.create({ ...base, productName: 'First' });
    await expect(ProductRate.create({ ...base, productName: 'Second' })).rejects.toMatchObject({ code: 11000 });
    await ProductRate.create({ ...base, productName: 'Inactive copy', isActive: false }); // inactive ones may share it
  });
});

describe('a sales order pending approval cannot be pushed into production', () => {
  let product;
  beforeAll(async () => {
    product = (await api('post', '/api/product-rates', { materialType: 'Flex', productName: 'Approval flex', rules: [{ slabs: [{ from: 1, to: null, exclusiveRate: 5 }] }] })).body.data.product;
  });
  let n = 0;
  const order = async () => (await api('post', '/api/sales-orders', { customerId: String(cust._id), clientRequestId: `appr-${Date.now()}-${n += 1}`, salesType: 'Retail', lines: [{ productId: String(product._id), copies: 10, stages: { design: true, printing: true } }] })).body.data.order;

  test('Jobs status, flow stage, the edit form and Sales Orders stages all refuse it', async () => {
    const so = await order();
    expect(so.approval.status).toBe('pending');
    for (const status of ['production_ready', 'completed', 'delivered', 'design_in_progress']) {
      const r = await api('post', `/api/jobs/${so._id}/update-status`, { status, skipProof: true, skipProofReason: 'exempt for the test' });
      expect([r.status, r.body.code]).toEqual([409, 'APPROVAL_REQUIRED']);
    }
    for (const stage of ['production_ready', 'job_complete', 'product_received']) {
      const r = await api('post', `/api/jobs/${so._id}/update-flow-stage`, { stage, skipProof: true, skipProofReason: 'exempt for the test' });
      expect([r.status, r.body.code]).toEqual([409, 'APPROVAL_REQUIRED']);
    }
    expect((await api('put', `/api/jobs/${so._id}`, { title: so.title, customerId: String(cust._id), status: 'completed' })).body.code).toBe('APPROVAL_REQUIRED');
    expect((await api('put', `/api/jobs/${so._id}`, { title: so.title, customerId: String(cust._id), flowStage: 'job_complete' })).body.code).toBe('APPROVAL_REQUIRED');
    expect((await api('post', `/api/sales-orders/${so._id}/stages/design`, { action: 'start' })).body.code).toBe('APPROVAL_REQUIRED');
    const after = await Job.findById(so._id).lean();
    expect(after.status).toBe('inquiry');
    expect(after.flowStage).not.toBe('job_complete');
  });

  test('it can still be cancelled, and once approved the normal rules apply (proof gate included)', async () => {
    const so = await order();
    expect((await api('post', `/api/sales-orders/${so._id}/approve`, {})).status).toBe(200);
    const blockedByProof = await api('post', `/api/jobs/${so._id}/update-status`, { status: 'production_ready' });
    expect(blockedByProof.body.code).toBe('PROOF_APPROVAL_REQUIRED'); // approval is not the only gate
    const other = await order();
    expect((await api('post', `/api/jobs/${other._id}/update-status`, { status: 'cancelled' })).status).toBe(200);
  });

  test('an ordinary job ticket is not affected', async () => {
    const j = (await api('post', '/api/jobs', { title: 'Plain', customerId: String(cust._id) })).body.data.job;
    expect((await api('post', `/api/jobs/${j._id}/update-status`, { status: 'design_in_progress' })).status).toBe(200);
  });
});
