/**
 * AI-mode assistant: tools run as the caller (permissions + business scope),
 * and the model's words never become the source of figures.
 */
jest.mock('axios');
const axios = require('axios');
const request = require('supertest');
const app = require('../src/app');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let a; let b;
beforeAll(async () => {
  await connectTestDb('ai');
  a = await createOrg('aia', { staffPermissions: ['Dashboard'] });
  b = await createOrg('aib');
  const ca = await make.customer(a.admin, { name: 'Alpha Traders' });
  const cb = await make.customer(b.admin, { name: 'Beta Foreign' });
  await make.invoice(a.admin, ca, { status: 'sent', paymentStatus: 'pending' });
  await make.invoice(b.admin, cb, { status: 'sent', paymentStatus: 'pending' });
});
afterAll(disconnectTestDb);
beforeEach(() => { process.env.ANTHROPIC_API_KEY = 'test-key'; axios.post.mockReset(); });

const toolUse = (name, input) => ({ data: { stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 't1', name, input }] } });
const say = (text) => ({ data: { stop_reason: 'end_turn', content: [{ type: 'text', text }] } });
const ask = (token, message) => request(app).post('/api/ai/ask').set(auth(token)).send({ message });

test('needs a message and a login', async () => {
  expect((await ask(a.tokens.admin, '  ')).status).toBe(400);
  expect((await request(app).post('/api/ai/ask').send({ message: 'hi' })).status).toBe(401);
});

test('503 AI_NOT_CONFIGURED without an API key', async () => {
  delete process.env.ANTHROPIC_API_KEY;
  const res = await ask(a.tokens.admin, 'unpaid invoices');
  expect(res.status).toBe(503);
  expect(res.body.code).toBe('AI_NOT_CONFIGURED');
});

test('a data question returns a table from the database, scoped to the caller\'s business', async () => {
  axios.post.mockResolvedValueOnce(toolUse('list_invoices', { filter: 'unpaid' })).mockResolvedValueOnce(say('You have one unpaid invoice.'));
  const res = await ask(a.tokens.admin, 'show unpaid invoices');
  expect(res.status).toBe(200);
  expect(res.body.data.reply).toBe('You have one unpaid invoice.');
  const table = res.body.data.blocks[0];
  expect(table.type).toBe('table');
  expect(table.rows.map((r) => r.customer)).toEqual(['Alpha Traders']);
  // The tool result sent back to the model carries the same rows, nothing from the other business.
  const toolResult = axios.post.mock.calls[1][1].messages.at(-1).content[0].content;
  expect(toolResult).toContain('Alpha Traders');
  expect(toolResult).not.toContain('Beta Foreign');
});

test('a login without Invoicing is refused by the tool, and no table is drawn', async () => {
  axios.post.mockResolvedValueOnce(toolUse('invoice_summary', {})).mockResolvedValueOnce(say('I can\'t show that.'));
  const res = await ask(a.tokens.staff1, 'how much is outstanding');
  expect(res.body.data.blocks).toEqual([]);
  expect(axios.post.mock.calls[1][1].messages.at(-1).content[0].content).toContain('not allowed');
});

test('open_page only opens pages the login may see', async () => {
  axios.post.mockResolvedValueOnce(toolUse('open_page', { href: '/payroll' })).mockResolvedValueOnce(say('No access.'));
  expect((await ask(a.tokens.staff1, 'open payroll')).body.data.navigate).toBeNull();

  axios.post.mockResolvedValueOnce(toolUse('open_page', { href: '/payroll' })).mockResolvedValueOnce(say('Opening payroll.'));
  expect((await ask(a.tokens.admin, 'open payroll')).body.data.navigate).toEqual({ href: '/payroll', title: 'Payroll' });
});

test('the model is only offered pages the login can open', async () => {
  axios.post.mockResolvedValueOnce(say('ok'));
  await ask(a.tokens.staff1, 'hello');
  const system = axios.post.mock.calls[0][1].system;
  expect(system).toContain('/ — Dashboard');
  expect(system).not.toContain('/payroll');
});

test('an upstream failure is a 502, not a crash', async () => {
  axios.post.mockRejectedValueOnce(new Error('boom'));
  expect((await ask(a.tokens.admin, 'hi')).status).toBe(502);
});
