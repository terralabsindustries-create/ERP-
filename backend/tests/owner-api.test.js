const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const ActivityLog = require('../src/models/ActivityLog');
const SubscriptionPurchase = require('../src/models/SubscriptionPurchase');
const { provisionCarbonOwner } = require('../scripts/provision-carbon-owner');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { generateToken } = require('../src/middleware/auth');
const { createOrg, auth } = require('./helpers/fixtures');

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY);
const previousIds = process.env.CARBON_OWNER_USER_IDS;
let operator; let operatorUser; let a; let b; let c; let d;
const owner = () => auth(operator.tokens.admin);
const OPERATOR_EMAIL = 'operator-login@example.test';
const get = (path, headers = owner()) => request(app).get(`/api/owner${path}`).set(headers);

const audit = (org, who, action, createdAt) => ActivityLog.collection.insertOne({
  action, description: `${action} (private detail)`, entityType: 'invoice', entityId: who._id, performedBy: who._id,
  performedByName: who.fullName, actionType: 'create', severity: 'low', userId: who._id, dataScope: org.dataScope,
  tenantId: org.dataScope, changes: { before: { secret: 'do-not-leak' } }, createdAt, updatedAt: createdAt
});

beforeAll(async () => {
  await connectTestDb('owner_api');
  a = await createOrg('alpha');           // trial, busy
  b = await createOrg('bravo');           // paid prepaid plan
  c = await createOrg('charlie');         // expired, idle
  d = await createOrg('delta');           // legacy plan ending in 5 days
  // The platform operator: a single login in a workspace of its own, made by the provisioning script.
  const provisioned = await provisionCarbonOwner({ email: OPERATOR_EMAIL, password: 'Operator-Pass-1' });
  operatorUser = await User.findById(provisioned.id);
  operator = { admin: operatorUser, dataScope: operatorUser.dataScope, tokens: { admin: generateToken(operatorUser._id) } };
  process.env.CARBON_OWNER_USER_IDS = String(operatorUser._id);

  // Alpha: admin + manager active in the last day / 10 days; staff1 disabled but recently seen; staff2 invited.
  await User.updateOne({ _id: a.admin._id }, { lastSeenAt: ago(0.1), lastLogin: ago(0.2) });
  await User.updateOne({ _id: a.manager._id }, { lastSeenAt: ago(10) });
  await User.updateOne({ _id: a.staff1._id }, { isActive: false, lastSeenAt: ago(1) });
  await User.updateOne({ _id: a.staff2._id }, { status: 'invited' });
  // Bravo: one user seen 20 days ago (30d only).
  await User.updateOne({ _id: b.staff1._id }, { lastSeenAt: ago(20) });
  // Charlie: nobody has used it in 60 days.
  await User.updateOne({ _id: c.admin._id }, { lastLogin: ago(60), 'subscription.endDate': ago(3), 'subscription.isActive': false });
  await User.updateOne({ _id: d.admin._id }, { 'subscription.plan': 'basic', 'subscription.endDate': new Date(Date.now() + 5 * DAY) });

  await SubscriptionPurchase.create({
    workspaceKey: `scope:${b.dataScope}`, dataScope: b.dataScope, purchasedBy: b.admin._id, packId: 'pack_3', months: 3,
    amountPaise: 100000, orderId: 'order_owner_api_1', status: 'paid', paidAt: ago(10)
  });
  // A refunded purchase never counts.
  await SubscriptionPurchase.create({
    workspaceKey: `scope:${c.dataScope}`, dataScope: c.dataScope, purchasedBy: c.admin._id, packId: 'pack_12', months: 12,
    amountPaise: 900000, orderId: 'order_owner_api_2', status: 'refunded', paidAt: ago(20)
  });

  await audit(a, a.admin, 'Alpha today', ago(0.05));
  await audit(a, a.admin, 'Alpha 5d', ago(5));
  await audit(a, a.manager, 'Alpha 20d', ago(20));
  await audit(b, b.admin, 'Bravo 3d', ago(3));
  await audit(operator, operator.admin, 'Operator own work', ago(1));
});

afterAll(async () => {
  if (previousIds === undefined) delete process.env.CARBON_OWNER_USER_IDS;
  else process.env.CARBON_OWNER_USER_IDS = previousIds;
  await disconnectTestDb();
});

const ENDPOINTS = ['/overview', '/businesses', `/businesses/x`, '/users', '/subscriptions', '/activity'];

describe('authorization', () => {
  // Authenticated requests write a last-seen heartbeat; put usage data back so the metric tests are exact.
  let snapshot;
  beforeAll(async () => { snapshot = await User.find({}).select('lastSeenAt lastLogin').lean(); });
  afterAll(async () => {
    for (const u of snapshot) {
      await User.collection.updateOne({ _id: u._id }, { $set: { lastSeenAt: u.lastSeenAt || null, lastLogin: u.lastLogin || null } });
    }
  });

  test.each(ENDPOINTS)('%s rejects requests with no token', async (path) => {
    expect((await request(app).get(`/api/owner${path}`)).status).toBe(401);
  });

  test.each(ENDPOINTS)('%s is closed to business admins, managers and staff of any business', async (path) => {
    for (const who of [a.tokens.admin, a.tokens.manager, b.tokens.admin, b.tokens.staff1]) {
      const res = await get(path, auth(who));
      expect(res.status).toBe(403);
      expect(JSON.stringify(res.body)).not.toMatch(/Alpha|Bravo|@example\.test/);
    }
  });

  test('a business admin cannot reach another business detail even by guessing its id', async () => {
    expect((await get(`/businesses/${b.dataScope}`, auth(a.tokens.admin))).status).toBe(403);
  });

  test('nobody has platform access while CARBON_OWNER_USER_IDS is empty', async () => {
    const keep = process.env.CARBON_OWNER_USER_IDS;
    process.env.CARBON_OWNER_USER_IDS = '';
    try { expect((await get('/overview')).status).toBe(403); } finally { process.env.CARBON_OWNER_USER_IDS = keep; }
  });

  test('a disabled owner account loses access', async () => {
    await User.updateOne({ _id: operator.admin._id }, { isActive: false });
    try { expect((await get('/overview')).status).toBe(401); } finally { await User.updateOne({ _id: operator.admin._id }, { isActive: true }); }
  });

  test('the owner is flagged in their own profile and ordinary admins are not', async () => {
    const me = await request(app).get('/api/auth/me').set(owner());
    expect(me.body.data.user.isCarbonOwner).toBe(true);
    const other = await request(app).get('/api/auth/me').set(auth(a.tokens.admin));
    expect(other.body.data.user.isCarbonOwner).toBe(false);
  });
});

describe('overview metrics', () => {
  let data;
  beforeAll(async () => { data = (await get('/overview')).body.data; });

  test('counts businesses from the database and leaves out the operator workspace', () => {
    expect(data.totals.businesses).toBe(4);
    expect(data.totals.users).toBe(16);
    expect(data.totals.newBusinesses7d).toBe(4);
  });

  test('user states: invited and disabled logins are not enabled users', () => {
    expect(data.totals.invitedUsers).toBe(1);
    expect(data.totals.disabledUsers).toBe(1);
    expect(data.totals.enabledUsers).toBe(14);
  });

  test('active users use the latest sign-in/app use, enabled accounts only', () => {
    // 7d: alpha admin only (manager 10d, disabled staff1 excluded). 30d: + alpha manager + bravo staff1.
    expect(data.totals.activeUsers7d).toBe(1);
    expect(data.totals.activeUsers30d).toBe(3);
    expect(data.totals.activeBusinesses7d).toBe(1);
    expect(data.totals.activeBusinesses30d).toBe(2);
  });

  test('audit actions are real windows and exclude the operator workspace', () => {
    expect(data.totals.actions1d).toBe(1);
    expect(data.totals.actions7d).toBe(3);
    expect(data.totals.actions30d).toBe(4);
  });

  test('subscription counts follow the app rule (refunded purchases do not count)', () => {
    expect(data.subscriptions).toMatchObject({ paid: 1, trial: 1, legacy: 1, expired: 1 });
  });

  test('definitions, recent signups and recent audit are included without private detail', () => {
    expect(data.definitions.activeUser).toBeTruthy();
    expect(data.recentSignups).toHaveLength(4);
    expect(data.recentAudit.length).toBeGreaterThan(0);
    expect(JSON.stringify(data)).not.toMatch(/do-not-leak|password|"changes"/);
  });
});

describe('businesses', () => {
  test('lists every business with user counts and subscription, paginated', async () => {
    const res = await get('/businesses?limit=2&page=2&sort=name');
    expect(res.status).toBe(200);
    expect(res.body.data.pagination).toEqual({ page: 2, limit: 2, total: 4, pages: 2 });
    expect(res.body.data.items).toHaveLength(2);
    expect(res.body.data.items.map((x) => x.name)).toEqual(['CHARLIE Printers', 'DELTA Printers']);
  });

  test('search matches name or owner email; filters narrow by subscription and activity', async () => {
    expect((await get('/businesses?search=bravo')).body.data.items.map((x) => x.id)).toEqual([b.dataScope]);
    expect((await get(`/businesses?search=${encodeURIComponent(a.admin.email)}`)).body.data.items.map((x) => x.id)).toEqual([a.dataScope]);
    expect((await get('/businesses?subscription=paid')).body.data.items.map((x) => x.id)).toEqual([b.dataScope]);
    expect((await get('/businesses?activity=active7d')).body.data.items.map((x) => x.id)).toEqual([a.dataScope]);
    expect((await get('/businesses?activity=inactive')).body.data.items.map((x) => x.id).sort()).toEqual([c.dataScope, d.dataScope].sort());
  });

  test('regex characters and operator objects in filters are treated as plain text', async () => {
    expect((await get('/businesses?search=.*')).body.data.items).toHaveLength(0);
    expect((await get('/businesses?search[$ne]=x&sort=constructor')).status).toBe(200);
  });

  test('per-business numbers', async () => {
    const alpha = (await get('/businesses?search=alpha')).body.data.items[0];
    expect(alpha).toMatchObject({ users: 4, enabledUsers: 2, invitedUsers: 1, disabledUsers: 1, activeUsers7d: 1, activeUsers30d: 2, actions7d: 2, actions30d: 3 });
  });

  test('detail shows only that business, with users, purchases and recent audit; unknown id is 404', async () => {
    const res = await get(`/businesses/${b.dataScope}`);
    expect(res.status).toBe(200);
    const body = res.body.data;
    expect(body.business.id).toBe(b.dataScope);
    expect(body.users).toHaveLength(4);
    expect(body.users.every((u) => u.business.id === b.dataScope)).toBe(true);
    expect(body.purchases).toHaveLength(1);
    expect(body.recentAudit.map((e) => e.action)).toEqual(['Bravo 3d']);
    expect(JSON.stringify(res.body)).not.toMatch(/Alpha|password|do-not-leak/);
    expect((await get('/businesses/does-not-exist')).status).toBe(404);
  });
});

describe('users', () => {
  test('platform-wide search shows business, role, status, sign-in and use', async () => {
    const res = await get(`/users?search=${encodeURIComponent(a.admin.email)}`);
    expect(res.body.data.items).toHaveLength(1);
    const u = res.body.data.items[0];
    expect(u).toMatchObject({ role: 'admin', status: 'active', business: { id: a.dataScope, name: 'ALPHA Printers' } });
    expect(u.lastSignInAt).toBeTruthy();
    expect(u.lastUsedAt).toBeTruthy();
    expect(u).not.toHaveProperty('password');
  });

  test('filters by business, role and account status, with pagination', async () => {
    expect((await get(`/users?businessId=${a.dataScope}`)).body.data.pagination.total).toBe(4);
    expect((await get('/users?role=admin')).body.data.pagination.total).toBe(4);
    expect((await get('/users?status=invited')).body.data.items.map((x) => x.id)).toEqual([String(a.staff2._id)]);
    expect((await get('/users?status=disabled')).body.data.items.map((x) => x.id)).toEqual([String(a.staff1._id)]);
    const page = await get('/users?limit=5&page=3');
    expect(page.body.data.items).toHaveLength(5);
    expect(page.body.data.pagination).toMatchObject({ total: 16, pages: 4, page: 3 });
  });

  test('the operator login is not listed as a customer user', async () => {
    expect((await get(`/users?search=${encodeURIComponent(operator.admin.email)}`)).body.data.items).toHaveLength(0);
  });
});

describe('subscriptions', () => {
  test('plan and expiry per business using the app rule', async () => {
    const rows = (await get('/subscriptions')).body.data.items;
    const by = Object.fromEntries(rows.map((r) => [r.id, r]));
    expect(by[a.dataScope]).toMatchObject({ status: 'trial', plan: 'free', isActive: true });
    expect(by[b.dataScope]).toMatchObject({ status: 'paid', plan: 'pack_3', isActive: true });
    expect(by[c.dataScope]).toMatchObject({ status: 'expired', isActive: false });
    expect(by[d.dataScope]).toMatchObject({ status: 'legacy', plan: 'basic', expiringSoon: true });
    expect(by[b.dataScope].daysLeft).toBeGreaterThan(70);
  });

  test('filters and summary', async () => {
    const res = (await get('/subscriptions?status=expiring')).body.data;
    expect(res.items.map((x) => x.id)).toEqual([d.dataScope]);
    expect(res.summary).toMatchObject({ paid: 1, trial: 1, legacy: 1, expired: 1, expiringSoon: 1 });
  });
});

describe('activity', () => {
  test('audit events with a business filter only show that business', async () => {
    const res = (await get(`/activity?businessId=${a.dataScope}&from=${ago(30).toISOString().slice(0, 10)}`)).body.data;
    expect(res.items.map((e) => e.action).sort()).toEqual(['Alpha 20d', 'Alpha 5d', 'Alpha today']);
    expect(res.items.every((e) => e.business.id === a.dataScope)).toBe(true);
    expect(JSON.stringify(res)).not.toMatch(/do-not-leak/);
    expect(res.daily.reduce((n, day) => n + day.actions, 0)).toBe(3);
  });

  test('date range narrows results and is validated', async () => {
    const day = (n) => ago(n).toISOString().slice(0, 10);
    const res = (await get(`/activity?businessId=${a.dataScope}&from=${day(6)}&to=${day(4)}`)).body.data;
    expect(res.items.map((e) => e.action)).toEqual(['Alpha 5d']);
    expect((await get('/activity?from=not-a-date')).status).toBe(400);
    expect((await get(`/activity?from=${day(1)}&to=${day(5)}`)).status).toBe(400);
  });

  test('pagination counts all matching events', async () => {
    const res = (await get(`/activity?from=${ago(30).toISOString().slice(0, 10)}&limit=2`)).body.data;
    expect(res.items).toHaveLength(2);
    expect(res.pagination).toMatchObject({ total: 4, pages: 2 });
  });

  test('usage view lists recent sign-ins/app use by business', async () => {
    const res = (await get(`/activity?kind=usage&businessId=${a.dataScope}&from=${ago(30).toISOString().slice(0, 10)}`)).body.data;
    expect(res.items.map((u) => u.id)).toEqual([String(a.admin._id), String(a.staff1._id), String(a.manager._id)]);
    expect(res.items[0].event).toBeTruthy();
  });
});

describe('owner provisioning', () => {
  const email = 'platform-owner@example.test';
  const password = 'Sup3r-Secret-Pass';

  test('hashes the password, never returns it, and signs in', async () => {
    const result = await provisionCarbonOwner({ email, password });
    expect(result.created).toBe(true);
    expect(JSON.stringify(result)).not.toContain(password);
    const stored = await User.findById(result.id).select('+password').lean();
    expect(stored.password).not.toBe(password);
    expect(stored.password).toMatch(/^\$2[aby]\$/);

    const before = process.env.CARBON_OWNER_USER_IDS;
    process.env.CARBON_OWNER_USER_IDS = `${before},${result.id}`;
    try {
      const login = await request(app).post('/api/auth/login').send({ email, password });
      expect(login.status).toBe(200);
      expect(login.body.data.user.isCarbonOwner).toBe(true);
      expect(JSON.stringify(login.body)).not.toMatch(/\$2[aby]\$|Sup3r-Secret/);
      expect((await get('/overview', auth(login.body.token))).status).toBe(200);
    } finally { process.env.CARBON_OWNER_USER_IDS = before; }
    // Without being listed by ID, the same valid login has no platform access.
    const login = await request(app).post('/api/auth/login').send({ email, password });
    expect((await get('/overview', auth(login.body.token))).status).toBe(403);
  });

  test('is repeatable, keeps the same id, and rotates the password', async () => {
    const first = await User.findOne({ email });
    const again = await provisionCarbonOwner({ email, password: 'Another-Pass-9' });
    expect(again).toMatchObject({ created: false, id: String(first._id) });
    expect((await request(app).post('/api/auth/login').send({ email, password })).status).toBe(401);
    expect((await request(app).post('/api/auth/login').send({ email, password: 'Another-Pass-9' })).status).toBe(200);
  });

  test('refuses a missing email or short password', async () => {
    await expect(provisionCarbonOwner({ email: 'nope', password })).rejects.toThrow(/email/i);
    await expect(provisionCarbonOwner({ email, password: 'short' })).rejects.toThrow(/at least/);
  });
});
