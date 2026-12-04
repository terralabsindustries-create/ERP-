/**
 * "Tell the customer it's ready" on WhatsApp (#27):
 *  - free text is reported as "accepted", never "sent", because Meta delivers it
 *    only inside the 24-hour customer-service window and reports a failure
 *    (131047) later, on the status webhook;
 *  - that webhook failure is recorded on the job and shown with a plain reason;
 *  - a business can choose an approved template (checked against Meta: exists,
 *    right language, APPROVED, every variable mapped), and notices then go as
 *    that template with the job's values;
 *  - a template send is also only "accepted" until the webhook confirms it:
 *    Meta's message ID is acceptance, not delivery (review, 2 Dec).
 * Meta is never called: global fetch is mocked.
 */
const crypto = require('crypto');
const request = require('supertest');
const app = require('../src/app');
const Job = require('../src/models/Job');
const Settings = require('../src/models/Settings');
const PaymentReminder = require('../src/models/PaymentReminder');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');
const { STARTER_TEMPLATES, buildComponents } = require('../src/config/whatsappStarterTemplates');

const SECRET = 'test-app-secret';
let org;
let cust;
let fetchSpy;
let metaCalls;
let metaReply;
let templateList;

const api = (token) => ({
  get: (url) => request(app).get(url).set(auth(token)),
  post: (url, body) => request(app).post(url).set(auth(token)).send(body)
});

/** Posts a signed Meta webhook, as Meta would. */
const webhook = (statuses) => {
  const raw = JSON.stringify({ object: 'whatsapp_business_account', entry: [{ changes: [{ field: 'messages', value: { statuses } }] }] });
  const sig = 'sha256=' + crypto.createHmac('sha256', SECRET).update(raw).digest('hex');
  return request(app).post('/api/whatsapp/webhook').set('Content-Type', 'application/json').set('X-Hub-Signature-256', sig).send(raw);
};

/** The webhook answers before it processes; wait until the job shows the change. */
async function noticeOf(jobId, messageId, until) {
  for (let i = 0; i < 40; i += 1) {
    const j = await Job.findById(jobId).lean();
    const n = (j.readyNotices || []).find((x) => x.messageId === messageId);
    if (n && (!until || until(n))) return n;
    await new Promise((r) => setTimeout(r, 50));
  }
  return (await Job.findById(jobId).lean()).readyNotices?.find((x) => x.messageId === messageId);
}

let msgSeq = 0;
beforeAll(async () => {
  process.env.FACEBOOK_APP_SECRET = SECRET;
  await connectTestDb('job_ready_whatsapp');
  org = await createOrg('jrw', { staffPermissions: ['Dashboard', 'Jobs', 'Jobs: View', 'Jobs: Change Status', 'WhatsApp'] });
  cust = await make.customer(org.admin, { name: 'Anitha Menon', phone: '9847012345' });
  await Settings.findOneAndUpdate(
    { userId: org.admin._id },
    { $set: { companyName: 'Lotus Prints', whatsappIntegration: { enabled: true, wabaId: 'WABA1', phoneNumberId: 'PN1', accessToken: 'TOKEN' } } },
    { upsert: true }
  );
  fetchSpy = jest.spyOn(global, 'fetch').mockImplementation(async (url, opts = {}) => {
    const u = String(url);
    if (u.includes('/message_templates')) return { ok: true, json: async () => ({ data: templateList }) };
    if (u.endsWith('/messages')) {
      metaCalls.push(JSON.parse(opts.body));
      return metaReply();
    }
    return { ok: true, json: async () => ({ display_phone_number: '+91 90000 00000' }) };
  });
});
beforeEach(() => {
  metaCalls = [];
  metaReply = async () => ({ ok: true, json: async () => ({ messages: [{ id: `wamid.${++msgSeq}` }] }) });
  templateList = [];
});
afterAll(async () => {
  fetchSpy.mockRestore();
  delete process.env.FACEBOOK_APP_SECRET;
  await disconnectTestDb();
});

test('the starter templates include an approvable "job_ready" template', () => {
  const t = STARTER_TEMPLATES.find((x) => x.name === 'job_ready');
  expect(t).toMatchObject({ category: 'UTILITY', mapping: { 1: 'customerName', 2: 'jobTitle', 3: 'jobNumber', 4: 'businessName' } });
  const [body] = buildComponents(t, { businessName: 'Lotus Prints' });
  expect(body.example.body_text[0]).toEqual(['Rajesh Kumar', 'Shop front flex banner', 'JOB-2627-0142', 'Lotus Prints']);
  // Meta rules: the body neither starts nor ends with a variable.
  expect(body.text.trim()).not.toMatch(/^\{\{|\}\}$/);
});

describe('without a template (free text)', () => {
  let job;
  let messageId;

  test('is reported as accepted with the 24-hour caveat, never as sent', async () => {
    // Assigned to the printing-team login, which sees only its own and assigned jobs.
    job = await make.job(org.admin, cust, { title: 'Wedding cards', status: 'completed', assignedTo: { handlerId: org.staff1._id, handlerName: 'Staff One' } });
    const res = await api(org.tokens.staff1).post(`/api/jobs/${job._id}/notify-ready`, { channels: ['whatsapp'] });
    expect(res.status).toBe(200);
    expect(res.body.data.results.whatsapp).toMatchObject({ status: 'accepted', via: 'text' });
    expect(res.body.data.results.whatsapp.message).toMatch(/last 24 hours/);
    expect(res.body.message).toMatch(/delivery not confirmed/);
    expect(metaCalls).toHaveLength(1);
    expect(metaCalls[0]).toMatchObject({ type: 'text', to: '9847012345' });
    messageId = res.body.data.results.whatsapp.messageId;
    const notice = await noticeOf(job._id, messageId);
    expect(notice).toMatchObject({ via: 'text', status: 'accepted' });
  });

  test("Meta's later 131047 failure is recorded on the job with a plain reason", async () => {
    const res = await webhook([{ id: messageId, status: 'failed', timestamp: String(Math.floor(Date.now() / 1000)), errors: [{ code: 131047, title: 'Re-engagement message' }] }]);
    expect(res.status).toBe(200);
    const notice = await noticeOf(job._id, messageId, (n) => n.status === 'failed');
    expect(notice).toMatchObject({ status: 'failed', failureCode: '131047' });
    expect(notice.failureReason).toMatch(/last 24 hours/);
    // A late "delivered" for the same message does not hide the failure.
    await webhook([{ id: messageId, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }]);
    await new Promise((r) => setTimeout(r, 200));
    expect((await noticeOf(job._id, messageId)).status).toBe('failed');
  });

  test('the job shows the mode and the last notice', async () => {
    const res = await api(org.tokens.staff1).get(`/api/jobs/${job._id}/notify-ready`);
    expect(res.status).toBe(200);
    expect(res.body.data.whatsapp).toEqual({ connected: true, mode: 'text', template: null });
    expect(res.body.data.notices[0]).toMatchObject({ status: 'failed', failureCode: '131047' });
  });

  test('delivery updates move a notice forward', async () => {
    const j2 = await make.job(org.admin, cust, { title: 'Letterheads', status: 'completed' });
    const res = await api(org.tokens.admin).post(`/api/jobs/${j2._id}/notify-ready`, { channels: ['whatsapp'] });
    const id = res.body.data.results.whatsapp.messageId;
    await webhook([{ id, status: 'read', timestamp: String(Math.floor(Date.now() / 1000)) }]);
    expect((await noticeOf(j2._id, id, (n) => n.status === 'read')).status).toBe('read');
  });

  test('a refusal at send time is "failed" and nothing is reported as sent', async () => {
    metaReply = async () => ({ ok: false, json: async () => ({ error: { message: 'Recipient phone number not in allowed list' } }) });
    const j3 = await make.job(org.admin, cust, { title: 'Stickers', status: 'completed' });
    const res = await api(org.tokens.admin).post(`/api/jobs/${j3._id}/notify-ready`, { channels: ['whatsapp'] });
    expect(res.status).toBe(502);
    expect(res.body.code).toBe('NOT_SENT');
    expect(res.body.data.results.whatsapp).toMatchObject({ status: 'failed', message: 'Recipient phone number not in allowed list' });
    expect((await Job.findById(j3._id).lean()).readyNotices).toBeUndefined();
  });

  test('payment-reminder delivery updates still reach the reminder', async () => {
    const inv = await make.invoice(org.admin, cust, [{ amount: 100, rate: 18 }]);
    const r = await PaymentReminder.create({
      invoiceId: inv._id, customerId: cust._id, customerName: cust.name, customerPhone: cust.phone, invoiceNumber: inv.invoiceNumber,
      totalAmount: 118, balanceAmount: 118, dueDate: new Date(), daysOverdue: 0, reminderType: 'manual', messageContent: 'x',
      status: 'sent', whatsappMessageId: 'wamid.reminder-1', reminderCount: 1, userId: org.admin._id, dataScope: org.dataScope
    });
    await webhook([{ id: 'wamid.reminder-1', status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }]);
    let status;
    for (let i = 0; i < 40 && status !== 'delivered'; i += 1) {
      status = (await PaymentReminder.findById(r._id).lean()).status;
      if (status !== 'delivered') await new Promise((res) => setTimeout(res, 50));
    }
    expect(status).toBe('delivered');
  });
});

describe('choosing an approved template', () => {
  const URL = '/api/whatsapp/settings/job-ready-template';
  const jobReady = (status = 'APPROVED', language = 'en_US') => ({
    name: 'job_ready', status, language, category: 'UTILITY',
    components: buildComponents(STARTER_TEMPLATES.find((t) => t.name === 'job_ready'))
  });

  test('needs "Settings: Edit"', async () => {
    templateList = [jobReady()];
    expect((await api(org.tokens.staff1).post(URL, { metaTemplateName: 'job_ready' })).status).toBe(403);
  });

  test('refuses a template that is missing, in another language, or not approved', async () => {
    templateList = [];
    expect((await api(org.tokens.admin).post(URL, { metaTemplateName: 'job_ready' })).status).toBe(400);
    templateList = [jobReady('APPROVED', 'en_GB')];
    const lang = await api(org.tokens.admin).post(URL, { metaTemplateName: 'job_ready', metaTemplateLanguage: 'en_US' });
    expect(lang.status).toBe(400);
    expect(lang.body.message).toMatch(/en_GB/);
    templateList = [jobReady('PENDING')];
    const pending = await api(org.tokens.admin).post(URL, { metaTemplateName: 'job_ready' });
    expect(pending.status).toBe(409);
    expect(pending.body.message).toMatch(/pending/);
    expect((await Settings.findOne({ userId: org.admin._id }).lean()).jobReadyNotification?.metaTemplateName).toBeUndefined();
  });

  test('a custom template needs every variable mapped to a job value', async () => {
    templateList = [{ name: 'order_ready_ml', status: 'APPROVED', language: 'ml', components: [{ type: 'BODY', text: 'Hello {{1}}, order {{2}} is ready.' }] }];
    const missing = await api(org.tokens.admin).post(URL, { metaTemplateName: 'order_ready_ml', metaTemplateLanguage: 'ml', templateVariableMapping: { 1: 'customerName' } });
    expect(missing.status).toBe(400);
    expect(missing.body.message).toMatch(/\{\{2\}\}/);
    const bad = await api(org.tokens.admin).post(URL, { metaTemplateName: 'order_ready_ml', metaTemplateLanguage: 'ml', templateVariableMapping: { 1: 'customerName', 2: 'totalAmount' } });
    expect(bad.status).toBe(400);
    const ok = await api(org.tokens.admin).post(URL, { metaTemplateName: 'order_ready_ml', metaTemplateLanguage: 'ml', templateVariableMapping: { 1: 'customerName', 2: 'jobNumber' } });
    expect(ok.status).toBe(200);
    expect(ok.body.data.template).toEqual({ name: 'order_ready_ml', language: 'ml', mapping: { 1: 'customerName', 2: 'jobNumber' } });
  });

  test('the starter template maps itself, and notices then go as that template', async () => {
    templateList = [jobReady()];
    const saved = await api(org.tokens.manager).post(URL, { metaTemplateName: 'job_ready' });
    // The manager preset in the fixtures has no "Settings: Edit".
    expect(saved.status).toBe(403);
    const res = await api(org.tokens.admin).post(URL, { metaTemplateName: 'job_ready' });
    expect(res.status).toBe(200);
    expect(res.body.data.template.mapping).toEqual({ 1: 'customerName', 2: 'jobTitle', 3: 'jobNumber', 4: 'businessName' });
    const read = await api(org.tokens.staff1).get(URL);
    expect(read.body.data.template).toMatchObject({ name: 'job_ready', language: 'en_US' });

    const job = await make.job(org.admin, cust, { title: 'Shop board', status: 'completed', orderNumber: 'JOB-2627-0077', assignedTo: { handlerId: org.staff1._id, handlerName: 'Staff One' } });
    const opts = await api(org.tokens.staff1).get(`/api/jobs/${job._id}/notify-ready`);
    expect(opts.body.data.whatsapp).toMatchObject({ mode: 'template', template: { name: 'job_ready', language: 'en_US' } });
    const sent = await api(org.tokens.staff1).post(`/api/jobs/${job._id}/notify-ready`, { channels: ['whatsapp'], message: 'Come after 5' });
    expect(sent.status).toBe(200);
    // Accepted by Meta, not yet confirmed delivered.
    expect(sent.body.data.results.whatsapp).toMatchObject({ status: 'accepted', via: 'template', template: 'job_ready' });
    expect(sent.body.message).toMatch(/delivery not confirmed/);
    expect(sent.body.data.results.whatsapp.note).toMatch(/email only/);
    expect(metaCalls[0]).toMatchObject({
      type: 'template',
      template: {
        name: 'job_ready', language: { code: 'en_US' },
        components: [{ type: 'body', parameters: [
          { type: 'text', text: 'Anitha Menon' }, { type: 'text', text: 'Shop board' },
          { type: 'text', text: 'JOB-2627-0077' }, { type: 'text', text: 'Lotus Prints' }
        ] }]
      }
    });
    const messageId = sent.body.data.results.whatsapp.messageId;
    expect(await noticeOf(job._id, messageId)).toMatchObject({ via: 'template', template: 'job_ready', status: 'accepted' });
    // Only Meta's status webhook confirms it: sent, then delivered.
    expect((await webhook([{ id: messageId, status: 'sent', timestamp: String(Math.floor(Date.now() / 1000)) }])).status).toBe(200);
    expect(await noticeOf(job._id, messageId, (n) => n.status === 'sent')).toMatchObject({ status: 'sent' });
    expect((await webhook([{ id: messageId, status: 'delivered', timestamp: String(Math.floor(Date.now() / 1000)) }])).status).toBe(200);
    expect(await noticeOf(job._id, messageId, (n) => n.status === 'delivered')).toMatchObject({ status: 'delivered' });
  });

  test('an empty name goes back to free text', async () => {
    const res = await api(org.tokens.admin).post(URL, { metaTemplateName: '' });
    expect(res.status).toBe(200);
    expect(res.body.data.template).toBeNull();
    expect((await api(org.tokens.admin).get(URL)).body.data.template).toBeNull();
  });
});
