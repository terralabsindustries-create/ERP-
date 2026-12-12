/**
 * GSTR-1 B2B / B2CL / B2CS classification: valid vs invalid GSTIN, the B2CL limit
 * boundaries (strictly above ₹1,00,000 from 1 Aug 2024; ₹2,50,000 before), notes,
 * section summary / drill-down, and reconciliation with the sales register,
 * HSN summary and GSTR-3B.
 */
const request = require('supertest');
const app = require('../src/app');
const Settings = require('../src/models/Settings');
const Invoice = require('../src/models/Invoice');
const CreditNote = require('../src/models/CreditNote');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');
const { b2clLimitOn } = require('../src/services/gstReports');

let org;
let a;
let walkin;
let registered;
const api = (token) => ({
  get: (u) => request(app).get(u).set(auth(token)),
  post: (u, b) => request(app).post(u).set(auth(token)).send(b),
  patch: (u, b) => request(app).patch(u).set(auth(token)).send(b || {})
});
const line = (itemName, quantity, unitPrice, gstRate, hsnCode = '4911') => ({ itemName, quantity, unitPrice, gstRate, hsnCode });

/** Issue an invoice, then pin its date / value / GSTIN directly (boundary values cannot be hit through tax rounding). */
async function issue({ customer, items, date, total, gstin, ...rest }) {
  const r = await a.post('/api/invoices', { customerId: customer._id, status: 'sent', items, ...rest });
  expect(r.status).toBe(201);
  const inv = r.body.data.invoice;
  const $set = {};
  if (date) $set.invoiceDate = new Date(date);
  if (total != null) $set.totalAmount = total;
  if (gstin !== undefined) $set.customerGstNumber = gstin;
  if (Object.keys($set).length) await Invoice.updateOne({ _id: inv._id }, { $set });
  return { ...inv, ...$set };
}
const report = async (month) => {
  const res = await a.get(`/api/gst-reports?month=${month}`);
  expect(res.status).toBe(200);
  return res.body.data;
};
const sectionOf = (r, num) => r.gstr1.invoices.find((i) => i.invoiceNumber === num)?.section;

beforeAll(async () => {
  await connectTestDb('gstb2bb2c');
  org = await createOrg('gstb2');
  const s = await Settings.getOrCreateSettings(org.admin._id);
  s.companyName = 'GST Printers';
  s.gstNumber = '32AAPFU0939F1Z4'; // Kerala
  s.companyAddress = { state: 'Kerala' };
  await s.save();
  a = api(org.tokens.admin);
  walkin = await make.customer(org.admin, { name: 'Walk-in Buyer' });
  registered = await make.customer(org.admin, { name: 'Maharashtra Registered', gstNumber: '27AABCU9603R1ZN' });
});
afterAll(disconnectTestDb);

describe('B2CL limit boundaries', () => {
  test('limit by invoice date', () => {
    expect(b2clLimitOn(new Date('2024-07-31T23:59:59+05:30'))).toBe(250000);
    expect(b2clLimitOn(new Date('2024-08-01T00:00:00+05:30'))).toBe(100000);
    expect(b2clLimitOn(new Date('2026-11-15T10:00:00+05:30'))).toBe(100000);
  });

  test('from 1 Aug 2024: exactly ₹1,00,000 is B2CS; one paisa above is B2CL; intra-state never B2CL', async () => {
    const at = await issue({ customer: walkin, isInterState: true, placeOfSupply: '29', date: '2025-01-10T10:00:00+05:30', total: 100000, items: [line('At limit', 1, 84745.76, 18)] });
    const over = await issue({ customer: walkin, isInterState: true, placeOfSupply: '29', date: '2025-01-11T10:00:00+05:30', total: 100000.01, items: [line('Over limit', 1, 84745.77, 18)] });
    const intra = await issue({ customer: walkin, date: '2025-01-12T10:00:00+05:30', total: 500000, items: [line('Intra large', 1, 423728.81, 18)] });
    const r = await report('2025-01');
    expect(sectionOf(r, at.invoiceNumber)).toBe('b2cs');
    expect(sectionOf(r, over.invoiceNumber)).toBe('b2cl');
    expect(sectionOf(r, intra.invoiceNumber)).toBe('b2cs');
    expect(r.gstr1.b2cl.map((x) => x.invoiceNumber)).toEqual([over.invoiceNumber]);
    expect(r.reconciliation.balanced).toBe(true);
  });

  test('historical treatment kept: ₹2,00,000 inter-state is B2CS on 31 Jul 2024 but B2CL on 1 Aug 2024; ₹2,50,000.01 is B2CL before', async () => {
    const mk = (date, total, name) => issue({ customer: walkin, isInterState: true, placeOfSupply: '29', date, total, items: [line(name, 1, 1000, 18)] });
    const jul = await mk('2024-07-31T12:00:00+05:30', 200000, 'July 2 lakh');
    const julBig = await mk('2024-07-20T12:00:00+05:30', 250000.01, 'July over 2.5');
    const julAt = await mk('2024-07-21T12:00:00+05:30', 250000, 'July at 2.5');
    const aug = await mk('2024-08-01T09:00:00+05:30', 200000, 'Aug 2 lakh');
    const rJul = await report('2024-07');
    const rAug = await report('2024-08');
    expect(sectionOf(rJul, jul.invoiceNumber)).toBe('b2cs');
    expect(sectionOf(rJul, julAt.invoiceNumber)).toBe('b2cs');
    expect(sectionOf(rJul, julBig.invoiceNumber)).toBe('b2cl');
    expect(sectionOf(rAug, aug.invoiceNumber)).toBe('b2cl');
  });
});

describe('B2B vs invalid GSTIN', () => {
  let good;
  let bad;
  let walk;
  let r;
  beforeAll(async () => {
    const date = '2025-03-10T10:00:00+05:30';
    good = await issue({ customer: registered, isInterState: true, date, items: [line('Books', 10, 200, 12, '4901')] });
    bad = await issue({ customer: registered, isInterState: true, date, gstin: '27AABCU9603R1ZX', items: [line('Bad GSTIN', 10, 100, 18)] }); // wrong check digit
    walk = await issue({ customer: walkin, date, items: [line('Walk in', 10, 100, 18)] });
    // A credit note against the invalid-GSTIN invoice, and one against the valid B2B invoice.
    for (const [inv, taxableValue] of [[bad, 100], [good, 200]]) {
      const c = await a.post('/api/credit-notes', { noteType: 'credit', invoiceId: inv._id, reason: 'post_sale_discount', items: [{ invoiceLineRef: String(inv.items[0]._id), taxableValue }] });
      expect(c.status).toBe(201);
      expect((await a.patch(`/api/credit-notes/${c.body.data.note._id}/issue`)).status).toBe(200);
      await CreditNote.updateOne({ _id: c.body.data.note._id }, { $set: { noteDate: new Date(date) } }); // notes count by their own date
    }
    r = await report('2025-03');
  });

  test('a valid GSTIN is B2B; a blank GSTIN is B2C', () => {
    expect(sectionOf(r, good.invoiceNumber)).toBe('b2b');
    expect(sectionOf(r, walk.invoiceNumber)).toBe('b2cs');
    expect(r.gstr1.b2b.map((x) => x.invoiceNumber)).toEqual([good.invoiceNumber]);
  });

  test('an invalid GSTIN is flagged for correction, never silently reported as B2C', () => {
    expect(sectionOf(r, bad.invoiceNumber)).toBe('review');
    expect(r.gstr1.gstinReview).toEqual([expect.objectContaining({ invoiceNumber: bad.invoiceNumber, gstin: '27AABCU9603R1ZX', taxable: 1000, igst: 180 })]);
    // Not in B2B, B2CL, or the B2CS table (only the walk-in's 1,000 is).
    expect(r.gstr1.b2b.find((x) => x.invoiceNumber === bad.invoiceNumber)).toBeUndefined();
    const b2csTaxable = r.gstr1.b2cs.reduce((t, x) => t + x.taxable, 0);
    expect(b2csTaxable).toBe(1000);
    const w = r.warnings.find((x) => x.code === 'INVALID_GSTIN');
    expect(w).toMatchObject({ ref: bad.invoiceNumber });
    expect(w.message).toMatch(/NOT reported as B2C/);
    expect(r.gstr1.invoices.find((i) => i.invoiceNumber === bad.invoiceNumber).issue).toMatch(/Invalid GSTIN/);
  });

  test('notes follow their invoice: CDNR for B2B, held for a GSTIN to correct', () => {
    expect(r.gstr1.cdnr).toEqual([expect.objectContaining({ originalInvoice: good.invoiceNumber, noteType: 'C', taxable: 200 })]);
    expect(r.gstr1.cdnur).toHaveLength(0);
    expect(r.gstr1.gstinReviewNotes).toEqual([expect.objectContaining({ originalInvoice: bad.invoiceNumber, noteType: 'C', taxable: 100 })]);
    expect(r.registers.notes.map((n) => n.section).sort()).toEqual(['CDNR', 'GSTIN to correct']);
  });

  test('section summary: counts, taxable value, tax and notes', () => {
    const by = Object.fromEntries(r.gstr1.sections.map((s) => [s.key, s]));
    expect(by.b2b).toMatchObject({ invoices: 1, taxable: 2000, igst: 240, totalTax: 240, notes: { count: 1, taxable: -200, igst: -24 }, net: { taxable: 1800, igst: 216 } });
    expect(by.b2cs).toMatchObject({ invoices: 1, taxable: 1000, cgst: 90, sgst: 90, totalTax: 180 });
    expect(by.b2cl).toMatchObject({ invoices: 0, taxable: 0 });
    expect(by.review).toMatchObject({ invoices: 1, taxable: 1000, igst: 180, notes: { count: 1, taxable: -100 }, net: { taxable: 900, igst: 162 } });
  });

  test('drill-down lists the source invoices with their ids', () => {
    expect(r.gstr1.invoices.map((i) => i.section).sort()).toEqual(['b2b', 'b2cs', 'review']);
    for (const i of r.gstr1.invoices) expect(i.invoiceId).toMatch(/^[0-9a-f]{24}$/);
  });

  test('reconciles with the sales register, note register, HSN summary and GSTR-3B', () => {
    expect(r.reconciliation.balanced).toBe(true);
    expect(r.reconciliation.checks).toEqual({ salesRegister: true, noteRegister: true, allClassified: true, gstr3b: true, hsn: true, b2csTable: true });
    // Net of notes: 2000 + 1000 + 1000 − 200 − 100.
    expect(r.gstr3b.outwardTaxable.taxable).toBe(3700);
    expect(r.reconciliation.gstr1NetOfNotes).toMatchObject({ taxable: 3700, igst: 240 + 180 - 24 - 18, cgst: 90, sgst: 90 });
    expect(r.reconciliation.gstr1NetOfNotes.taxable).toBe(r.gstr3b.outwardTaxable.taxable);
    // The invalid-GSTIN invoice is kept out of the B2B HSN split (it is not B2B until corrected).
    expect(r.gstr1.hsnB2B.reduce((t, h) => t + h.taxable, 0)).toBe(1800);
    expect(r.gstr1.hsnB2C.reduce((t, h) => t + h.taxable, 0)).toBe(1900);
  });
});

describe('B2CL notes', () => {
  test('a credit note against a B2CL invoice from an earlier month is CDNUR and reconciles', async () => {
    const big = await issue({ customer: walkin, isInterState: true, placeOfSupply: '29', date: '2025-05-05T10:00:00+05:30', items: [line('Banners', 100, 1500, 18)] });
    const c = await a.post('/api/credit-notes', { noteType: 'credit', invoiceId: big._id, reason: 'post_sale_discount', items: [{ invoiceLineRef: String(big.items[0]._id), taxableValue: 1000 }] });
    expect(c.status).toBe(201);
    expect((await a.patch(`/api/credit-notes/${c.body.data.note._id}/issue`)).status).toBe(200);
    const inv = await report('2025-05');
    expect(sectionOf(inv, big.invoiceNumber)).toBe('b2cl');
    const thisMonthReport = await a.get(`/api/gst-reports?from=2025-05-01&to=2030-12-31`);
    const rep = thisMonthReport.body.data;
    expect(rep.gstr1.cdnur).toEqual([expect.objectContaining({ urType: 'B2CL', originalInvoice: big.invoiceNumber, taxable: 1000, igst: 180 })]);
    expect(rep.gstr1.sections.find((s) => s.key === 'b2cl')).toMatchObject({ invoices: 1, taxable: 150000, notes: { count: 1, taxable: -1000 }, net: { taxable: 149000, igst: 26820 } });
    expect(rep.reconciliation.balanced).toBe(true);
  });
});

test('the report stays labelled a working paper, not a filing', async () => {
  const r = await report('2025-03');
  expect(r.disclaimer).toMatch(/not a GST filing/i);
});
