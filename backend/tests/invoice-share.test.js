/**
 * "Share" on an unpaid or partly paid invoice hands over the invoice itself.
 *
 *  - POST /api/invoices/:id/share-link gives a link that opens that one invoice's PDF
 *    with no ERP login (what a phone's share sheet or WhatsApp passes on);
 *  - the link is not a link into the app: it answers only with that invoice's PDF, and
 *    a changed id / expiry / signature, an expired link, a draft or a cancelled bill get
 *    the same bare 404;
 *  - the WhatsApp message carries the same signed link instead of a public /temp file;
 *  - who may create a link follows who may download the PDF, within their own business.
 */
// invoices.js takes sendWhatsAppMessage at load, so it is replaced here (nothing real is sent).
jest.mock('../src/utils/metaWhatsApp', () => ({ ...jest.requireActual('../src/utils/metaWhatsApp'), sendWhatsAppMessage: jest.fn() }));
const request = require('supertest');
const app = require('../src/app');
const Invoice = require('../src/models/Invoice');
const Settings = require('../src/models/Settings');
const PDFService = require('../src/services/PDFService');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');
const { sharePath, validShare, MAX_AGE_MS } = require('../src/utils/invoiceShare');

let org; let other; let cust; let unpaid; let partial; let pdfSpy;
const admin = () => ({
  get: (url) => request(app).get(url).set(auth(org.tokens.admin)),
  post: (url, body) => request(app).post(url).set(auth(org.tokens.admin)).send(body || {})
});
const asPath = (url) => new URL(url).pathname; // the link as the phone would request it
const binary = (r, cb) => { const c = []; r.on('data', (d) => c.push(d)); r.on('end', () => cb(null, Buffer.concat(c))); };
const open = (url) => request(app).get(asPath(url)); // note: no Authorization header

beforeAll(async () => {
  await connectTestDb('invoice_share');
  org = await createOrg('share'); other = await createOrg('sharex');
  for (const o of [org, other]) {
    const s = await Settings.getOrCreateSettings(o.admin._id);
    Object.assign(s, { companyName: `${o.dataScope} Printers`, gstNumber: '32AAPFU0939F1Z4', companyAddress: { street: '1 Press Rd', city: 'Kochi', state: 'Kerala', zipCode: '682011' } });
    await s.save();
  }
  cust = await make.customer(org.admin, { name: 'Share Customer', phone: '9876543210' });
  unpaid = await make.invoice(org.admin, cust, { invoiceNumber: 'INV-SHARE-UNPAID', paymentStatus: 'pending', paidAmount: 0, balanceAmount: 1180 });
  partial = await make.invoice(org.admin, cust, { invoiceNumber: 'INV-SHARE-PART', status: 'sent', paymentStatus: 'partial', paidAmount: 400, balanceAmount: 780 });
  // The renderer needs a browser; the route is what is under test, so it gets a stand-in PDF naming its invoice.
  pdfSpy = jest.spyOn(PDFService, 'generateInvoicePDFFromHTML').mockImplementation(async (invoice) => Buffer.from(`%PDF-1.4 fake ${invoice.invoiceNumber}`));
});
afterAll(async () => { pdfSpy.mockRestore(); await disconnectTestDb(); });

describe.each([['unpaid', () => unpaid], ['partially paid', () => partial]])('%s invoice', (_label, get) => {
  test('the share link opens that invoice\'s PDF without signing in', async () => {
    const inv = get();
    const made = await admin().post(`/api/invoices/${inv._id}/share-link`);
    expect(made.status).toBe(200);
    expect(made.body.data).toMatchObject({ invoiceNumber: inv.invoiceNumber, fileName: `Invoice_${inv.invoiceNumber}.pdf` });
    expect(made.body.data.url).toMatch(/^https?:\/\/.+\/api\/invoice-share\//);
    const res = await open(made.body.data.url).buffer(true).parse(binary);
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/application\/pdf/);
    expect(res.headers['content-disposition']).toMatch(/^inline; filename="Invoice_INV-SHARE-/);
    expect(res.headers['cache-control']).toMatch(/no-store/);
    expect(res.body.toString()).toContain(inv.invoiceNumber);
  });
});

describe('what a link can and cannot open', () => {
  let link;
  beforeAll(async () => { link = (await admin().post(`/api/invoices/${unpaid._id}/share-link`)).body.data.url; });

  test('it opens only its own invoice: swapping the id for another invoice is refused', async () => {
    const [, , , , expires, signature] = asPath(link).split('/'); // '', api, invoice-share, id, expires, signature
    expect((await request(app).get(`/api/invoice-share/${partial._id}/${expires}/${signature}`)).status).toBe(404);
  });

  test('a changed expiry or signature, a malformed id, and the bare prefix are all a plain 404', async () => {
    const [, , , id, expires, signature] = asPath(link).split('/');
    const bad = [
      `/api/invoice-share/${id}/${Number(expires) + 1000}/${signature}`,
      `/api/invoice-share/${id}/${expires}/${'0'.repeat(64)}`,
      `/api/invoice-share/${id}/${expires}/short`,
      `/api/invoice-share/not-an-id/${expires}/${signature}`,
      '/api/invoice-share',
      `/api/invoice-share/${id}`
    ];
    for (const url of bad) {
      const res = await request(app).get(url);
      expect([404]).toContain(res.status);
      expect(res.headers['content-type'] || '').not.toMatch(/pdf/);
    }
  });

  test('an expired link is refused, and a link cannot be made to last longer than the maximum', () => {
    const past = sharePath(String(unpaid._id), Date.now() - MAX_AGE_MS - 1000);
    const [, , id, expires, signature] = past.path.split('/');
    expect(validShare(id, expires, signature)).toBe(false);
    const ok = sharePath(String(unpaid._id));
    const [, , id2, expires2, signature2] = ok.path.split('/');
    expect(validShare(id2, expires2, signature2)).toBe(true);
    // extending the expiry (even by a day) breaks the signature
    expect(validShare(id2, String(Number(expires2) + 86400000), signature2)).toBe(false);
  });

  test('the link is the PDF, never the app: it does not serve the dashboard or any other page', async () => {
    const res = await open(link);
    expect(res.headers['content-type']).not.toMatch(/html/);
    expect(res.headers['x-robots-tag']).toMatch(/noindex/);
  });

  test('once the invoice is cancelled its link stops working', async () => {
    const inv = await make.invoice(org.admin, cust, { invoiceNumber: 'INV-SHARE-CANCEL' });
    const url = (await admin().post(`/api/invoices/${inv._id}/share-link`)).body.data.url;
    expect((await open(url)).status).toBe(200);
    await Invoice.updateOne({ _id: inv._id }, { status: 'cancelled' });
    expect((await open(url)).status).toBe(404);
  });
});

describe('who can create a link', () => {
  test('a draft has no number yet and is not shared; a cancelled bill is not shared', async () => {
    const draft = await make.invoice(org.admin, cust, { status: 'draft' });
    const r = await admin().post(`/api/invoices/${draft._id}/share-link`);
    expect(r.status).toBe(409);
    expect(r.body.code).toBe('INVOICE_NOT_ISSUED');
    const cancelled = await make.invoice(org.admin, cust, { status: 'cancelled' });
    expect((await admin().post(`/api/invoices/${cancelled._id}/share-link`)).body.code).toBe('INVOICE_CANCELLED');
  });

  test('another business cannot make a link to this business\'s invoice; unknown ids are 404', async () => {
    const res = await request(app).post(`/api/invoices/${unpaid._id}/share-link`).set(auth(other.tokens.admin)).send({});
    expect(res.status).toBe(404);
    expect((await admin().post('/api/invoices/not-an-id/share-link')).status).toBe(404);
  });

  test('signing in is required to create a link', async () => {
    expect((await request(app).post(`/api/invoices/${unpaid._id}/share-link`).send({})).status).toBe(401);
  });

  test('a login without "Invoicing: Download PDF" cannot create one', async () => {
    const res = await request(app).post(`/api/invoices/${unpaid._id}/share-link`).set(auth(org.tokens.staff1)).send({});
    expect([401, 403]).toContain(res.status);
  });
});

describe('the WhatsApp message', () => {
  test('carries the signed invoice link, not a public temp file', async () => {
    const metaWhatsApp = require('../src/utils/metaWhatsApp');
    const send = metaWhatsApp.sendWhatsAppMessage.mockResolvedValue({ success: true, messageId: 'wamid.test' });
    const s = await Settings.getOrCreateSettings(org.admin._id);
    s.whatsappIntegration = { enabled: true, phoneNumberId: '123', accessToken: 'tok', wabaId: 'w' };
    await s.save();
    const res = await admin().post(`/api/invoices/${partial._id}/send-whatsapp`, { phone: '9876543210', metaTemplateName: 'invoice_link', templateVariableMapping: { 1: 'invoiceLink' } });
    expect(res.status).toBe(200);
    const variables = send.mock.calls[0][2].variables;
    const link = variables.map((v) => v.text).find((t) => String(t).includes('/api/invoice-share/'));
    expect(link).toBeDefined();
    expect(link).not.toMatch(/\/temp\//);
    expect((await open(link)).status).toBe(200);
  });
});
