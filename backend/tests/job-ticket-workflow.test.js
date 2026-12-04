/**
 * Job tickets: the "Not billed – do not invoice" hold (who may set it, every
 * way an invoice could be raised is blocked, lifting it), the printable job
 * ticket PDF, remarks/doubts, "tell the customer it's ready" never claiming a
 * send that did not happen, editing without "Change Status" cannot move the
 * stage, and inches entered on a job carried to the bill and its labels.
 */
const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const Job = require('../src/models/Job');
const Quotation = require('../src/models/Quotation');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');
const { sizeLabel, areaLabel } = require('../src/utils/billing');

let org;
let other;
let cust;
const api = (token) => ({
  get: (url) => request(app).get(url).set(auth(token)),
  post: (url, body) => request(app).post(url).set(auth(token)).send(body),
  put: (url, body) => request(app).put(url).set(auth(token)).send(body)
});
const binary = (res, cb) => { const c = []; res.on('data', (d) => c.push(d)); res.on('end', () => cb(null, Buffer.concat(c))); };

beforeAll(async () => {
  await connectTestDb('job_ticket_workflow');
  org = await createOrg('jt', { staffPermissions: ['Dashboard', 'Jobs', 'Jobs: View', 'Jobs: Create & Edit', 'Invoicing', 'Invoicing: Create & Edit'] });
  other = await createOrg('jtx');
  cust = await make.customer(org.admin, { name: 'Hold Customer' });
});
afterAll(disconnectTestDb);

describe('Not billed – do not invoice', () => {
  let job;
  beforeAll(async () => {
    job = await make.job(org.admin, cust, { title: 'Free reprint', status: 'completed' });
  });

  test('needs "Jobs: Billing Hold" and a reason', async () => {
    expect((await api(org.tokens.staff1).post(`/api/jobs/${job._id}/billing-hold`, { hold: true, reason: 'Free reprint' })).status).toBe(403);
    expect((await api(org.tokens.admin).post(`/api/jobs/${job._id}/billing-hold`, { hold: true, reason: '' })).status).toBe(400);
    const res = await api(org.tokens.admin).post(`/api/jobs/${job._id}/billing-hold`, { hold: true, reason: 'Free reprint for a misprint' });
    expect(res.status).toBe(200);
    expect(res.body.data.billingHold).toMatchObject({ active: true, reason: 'Free reprint for a misprint' });
  });

  test('blocks every way of invoicing the job', async () => {
    const direct = await api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), jobId: String(job._id), items: [{ itemName: 'Prints', quantity: 1, unitPrice: 100, gstRate: 18 }] });
    expect(direct.status).toBe(409);
    expect(direct.body.code).toBe('JOB_BILLING_HOLD');
    const pending = await api(org.tokens.admin).get('/api/invoices/pending-jobs?limit=100');
    expect(pending.body.data.jobs.map((j) => String(j._id))).not.toContain(String(job._id));
    const unlinked = await api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), items: [{ itemName: 'Prints', quantity: 1, unitPrice: 100, gstRate: 18 }] });
    expect(unlinked.status).toBe(201);
    const relink = await api(org.tokens.admin).put(`/api/invoices/${unlinked.body.data.invoice._id}`, { jobId: String(job._id) });
    expect(relink.status).toBe(409);
    const q = await Quotation.create({ quotationNumber: `QT-HOLD-${Date.now()}`, customer_id: cust._id, jobId: job._id, items: [{ item_name: 'Prints', quantity: 1, unit_price: 100, total_amount: 100 }], subtotal: 100, total_amount: 100, status: 'approved', userId: org.admin._id, dataScope: org.dataScope, valid_until: new Date(Date.now() + 864e5) }).catch(() => null);
    expect(q).toBeTruthy();
    {
      const conv = await api(org.tokens.admin).post(`/api/quotations/${q._id}/convert-to-invoice`, {});
      expect(conv.status).toBe(409);
      expect(conv.body.code).toBe('JOB_BILLING_HOLD');
    }
  });

  test('lifting the hold allows invoicing again, with who and when kept', async () => {
    const res = await api(org.tokens.admin).post(`/api/jobs/${job._id}/billing-hold`, { hold: false, reason: 'Customer agreed to pay' });
    expect(res.status).toBe(200);
    const stored = await Job.findById(job._id).lean();
    expect(stored.billingHold).toMatchObject({ active: false, reason: 'Free reprint for a misprint', clearedByName: expect.any(String) });
    const direct = await api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), jobId: String(job._id), items: [{ itemName: 'Prints', quantity: 1, unitPrice: 100, gstRate: 18 }] });
    expect(direct.status).toBe(201);
  });

  test('another business cannot hold this job', async () => {
    expect((await api(other.tokens.admin).post(`/api/jobs/${job._id}/billing-hold`, { hold: true, reason: 'Not ours' })).status).toBe(404);
  });
});

describe('printable job ticket', () => {
  test('a PDF for whoever may see the job, with or without prices', async () => {
    const job = await make.job(org.admin, cust, { title: 'Brochure A4', printSpecs: { quantity: 500, printSize: 'A4', paperType: 'Art paper 130 GSM', sheets: 250 }, items: [{ itemName: 'Brochure', description: 'Fold to A5', quantity: 500, unitPrice: 4, gstRate: 18 }] });
    const res = await api(org.tokens.admin).get(`/api/jobs/${job._id}/pdf`).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.body.subarray(0, 5).toString()).toBe('%PDF-');
    expect((await api(org.tokens.admin).get(`/api/jobs/${job._id}/pdf?prices=0&download=1`)).headers['content-disposition']).toMatch(/^attachment/);
    expect((await api(other.tokens.admin).get(`/api/jobs/${job._id}/pdf`)).status).toBe(404);
  });
});

describe('remarks on jobs and bills', () => {
  test('the team records doubts and resolves them; other businesses see nothing', async () => {
    const job = await make.job(org.admin, cust, { title: 'Wedding cards' });
    const add = await api(org.tokens.admin).post('/api/remarks', { entityType: 'job', entityId: String(job._id), kind: 'doubt', text: 'Gold foil or silver?' });
    expect(add.status).toBe(201);
    const list = await api(org.tokens.admin).get(`/api/remarks?entityType=job&entityId=${job._id}`);
    expect(list.body.data.remarks).toHaveLength(1);
    expect(list.body.data.remarks[0]).toMatchObject({ kind: 'doubt', text: 'Gold foil or silver?', resolved: false });
    const resolved = await request(app).patch(`/api/remarks/${add.body.data.remark._id}`).set(auth(org.tokens.admin)).send({ resolved: true });
    expect(resolved.body.data.remark.resolved).toBe(true);
    expect((await api(other.tokens.admin).get(`/api/remarks?entityType=job&entityId=${job._id}`)).status).toBe(404);
    expect((await api(other.tokens.admin).post('/api/remarks', { entityType: 'job', entityId: String(job._id), text: 'x' })).status).toBe(404);
  });
});

describe('telling the customer the work is ready', () => {
  test('only for completed work, and never claims a send that did not happen', async () => {
    const open = await make.job(org.admin, cust, { title: 'Still printing', status: 'ready_for_print' });
    expect((await api(org.tokens.admin).post(`/api/jobs/${open._id}/notify-ready`, { channels: ['email'] })).status).toBe(409);
    const done = await make.job(org.admin, cust, { title: 'Done job', status: 'completed' });
    const res = await api(org.tokens.admin).post(`/api/jobs/${done._id}/notify-ready`, { channels: ['whatsapp', 'email'] });
    // No WhatsApp Business connected and no email set up in tests (or the customer has no email).
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('NOT_SENT');
    expect(['not_configured', 'no_contact']).toContain(res.body.data.results.whatsapp.status);
    expect(['not_configured', 'no_contact', 'failed']).toContain(res.body.data.results.email.status);
  });
});

test('editing a job without "Change Status" cannot move its stage', async () => {
  const job = await make.job(org.staff1, cust, { title: 'Staff job', status: 'design_in_progress' });
  const res = await api(org.tokens.staff1).put(`/api/jobs/${job._id}`, { title: 'Staff job (renamed)', customerId: String(cust._id), status: 'completed' });
  expect(res.status).toBe(403);
  const ok = await api(org.tokens.staff1).put(`/api/jobs/${job._id}`, { title: 'Staff job (renamed)', customerId: String(cust._id), status: 'design_in_progress' });
  expect(ok.status).toBe(200);
  await User.updateOne({ _id: org.staff1._id }, { $addToSet: { permissions: 'Jobs: Change Status' } });
  // With the permission, a stage that needs an approved proof is still refused through the edit form (proof gate).
  const gated = await api(org.tokens.staff1).put(`/api/jobs/${job._id}`, { title: 'Staff job (renamed)', customerId: String(cust._id), status: 'design_approved' });
  expect(gated.status).toBe(409);
  expect(gated.body.code).toBe('PROOF_APPROVAL_REQUIRED');
  expect((await api(org.tokens.staff1).put(`/api/jobs/${job._id}`, { title: 'Staff job (renamed)', customerId: String(cust._id), status: 'quotation_approved' })).status).toBe(200);
});

test('inches entered on a job stay inches on the job, the bill and its labels', async () => {
  const res = await api(org.tokens.admin).post('/api/jobs', {
    title: 'Window vinyl', customerId: String(cust._id), priority: 'medium',
    items: [{ itemName: 'Vinyl', itemType: 'Square Feet', unit: 'sqft', length: 2, width: 3, quantity: 2, unitPrice: 50, gstRate: 18, dimensionUnit: 'in' }]
  });
  expect(res.status).toBe(201);
  const job = res.body.data.job;
  expect(job.items[0].dimensionUnit).toBe('in');
  const inv = await api(org.tokens.admin).post('/api/invoices', { customerId: String(cust._id), jobId: String(job._id || job.id), items: [{ itemName: 'Vinyl', unit: 'sqft', length: 2, width: 3, quantity: 2, unitPrice: 50, gstRate: 18, dimensionUnit: 'in' }] });
  expect(inv.status).toBe(201);
  const line = inv.body.data.invoice.items[0];
  expect(line).toMatchObject({ dimensionUnit: 'in', totalSquareFeet: 12, totalAmount: 600 });
  expect(sizeLabel(line)).toBe('24 × 36 in');
  expect(areaLabel(line.totalSquareFeet, 'sqft', 'in')).toBe('1,728 sq in (12 sq ft)');
});

test('inches on a quotation are kept, printed, and carried to the invoice it becomes', async () => {
  const PDFService = require('../src/services/PDFService');
  const res = await api(org.tokens.admin).post('/api/quotations', {
    customer_id: String(cust._id), valid_until: new Date(Date.now() + 7 * 864e5).toISOString(),
    items: [{ item_name: 'Window vinyl', unit: 'sqft', length: 2, width: 3, quantity: 2, unit_price: 50, tax_rate: 18, dimension_unit: 'in' }]
  });
  expect(res.status).toBe(201);
  const q = res.body.data.quotation;
  expect(q.items[0]).toMatchObject({ dimension_unit: 'in', total_area: 12 });
  const doc = PDFService.quotationDocument(q, { currency: 'INR' });
  expect(doc.items[0]).toMatchObject({ size: '24 × 36 in', area: '1,728 sq in (12 sq ft)' });
  const conv = await api(org.tokens.admin).post(`/api/quotations/${q._id}/convert-to-invoice`, {});
  expect(conv.status).toBe(201);
  expect(conv.body.data.invoice.items[0].dimensionUnit).toBe('in');
});

test('a login that sees only its own jobs can open, edit and print the ones assigned to it', async () => {
  const assigned = await make.job(org.admin, cust, { title: 'Assigned to staff', status: 'design_in_progress', assignedTo: { handlerId: org.staff1._id, handlerName: 'Staff One' } });
  const notMine = await make.job(org.admin, cust, { title: 'Someone else\'s job' });
  const list = await api(org.tokens.staff1).get('/api/jobs?limit=100');
  const titles = list.body.data.jobs.map((j) => j.title);
  expect(titles).toContain('Assigned to staff');
  expect(titles).not.toContain("Someone else's job");
  const board = (await api(org.tokens.staff1).get('/api/jobs/board')).body.data.jobs.map((j) => j.title);
  expect(board).toContain('Assigned to staff');
  expect(board).not.toContain("Someone else's job");
  expect((await api(org.tokens.staff1).get(`/api/jobs/${assigned._id}`)).status).toBe(200);
  expect((await api(org.tokens.staff1).put(`/api/jobs/${assigned._id}`, { title: 'Assigned to staff (edited)', customerId: String(cust._id) })).status).toBe(200);
  expect((await api(org.tokens.staff1).get(`/api/jobs/${assigned._id}/pdf`)).status).toBe(200);
  expect((await api(org.tokens.staff1).get(`/api/jobs/${notMine._id}`)).status).toBe(404);
  expect((await api(org.tokens.staff1).put(`/api/jobs/${notMine._id}`, { title: 'x', customerId: String(cust._id) })).status).toBe(404);
});

