const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const SubscriptionPurchase = require('../src/models/SubscriptionPurchase');
const ownerService = require('../src/services/ownerService');
const { provisionCarbonOwner } = require('../scripts/provision-carbon-owner');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const { generateToken } = require('../src/middleware/auth');

const previousIds = process.env.CARBON_OWNER_USER_IDS;
let operator; let business; let other;
const ownerAuth = () => auth(generateToken(operator._id));

beforeAll(async () => {
  await connectTestDb('owner_analytics');
  business = await createOrg('subscriber');
  other = await createOrg('trial');
  const result = await provisionCarbonOwner({ email: 'platform-owner@example.test', password: 'Owner-Pass-123' });
  operator = await User.findById(result.id);
  process.env.CARBON_OWNER_USER_IDS = String(operator._id);
  await User.updateOne({ _id: business.staff1._id }, { lastSeenAt: new Date() });
  await SubscriptionPurchase.create({
    workspaceKey: `scope:${business.dataScope}`, dataScope: business.dataScope,
    purchasedBy: business.admin._id, packId: 'M1', months: 1, amountPaise: 199900,
    refundedPaise: 10000, orderId: 'order_owner_analytics', status: 'paid', paidAt: new Date()
  });
});

afterAll(async () => {
  if (previousIds === undefined) delete process.env.CARBON_OWNER_USER_IDS;
  else process.env.CARBON_OWNER_USER_IDS = previousIds;
  await disconnectTestDb();
});

test('owner overview is aggregate only and excludes the operator workspace', async () => {
  const response = await request(app).get('/api/owner/overview').set(ownerAuth());
  expect(response.status).toBe(200);
  const data = response.body.data;
  expect(data.totals).toMatchObject({ businesses: 2, users: 8, activeUsers7d: 1 });
  expect(data.subscriptions).toMatchObject({ payingBusinesses: 1, everPurchasedBusinesses: 1, purchasesThisMonth: 1, revenueThisMonthPaise: 189900, revenueThisYearPaise: 189900 });
  expect(data.subscriptions.packs.monthly).toBe(1);
  expect(data.subscriptions.monthly.at(-1)).toMatchObject({ purchases: 1, revenuePaise: 189900 });
  expect(data.subscriptions.yearly.at(-1)).toMatchObject({ purchases: 1, revenuePaise: 189900 });
  expect(JSON.stringify(data)).not.toMatch(/@example\.test|SUBSCRIBER Printers|TRIAL Printers|password/i);
});

test('ordinary business admin cannot read owner analytics', async () => {
  expect((await request(app).get('/api/owner/overview').set(auth(other.tokens.admin))).status).toBe(403);
});

test('owner cannot use ERP APIs; their account endpoints remain available', async () => {
  expect((await request(app).get('/api/customers').set(ownerAuth())).status).toBe(403);
  expect((await request(app).get('/api/dashboard').set(ownerAuth())).status).toBe(403);
  const me = await request(app).get('/api/auth/me').set(ownerAuth());
  expect(me.status).toBe(200);
  expect(me.body.data.user.isCarbonOwner).toBe(true);
});

test('owner user directory has separate filtered lists, safe fields, search and pagination', async () => {
  const all = await request(app).get('/api/owner/users?limit=3&page=1').set(ownerAuth());
  expect(all.status).toBe(200);
  expect(all.body.data).toMatchObject({ type: 'all', page: 1, limit: 3, total: 8, totalPages: 3 });
  expect(all.body.data.users).toHaveLength(3);
  expect(JSON.stringify(all.body.data)).not.toMatch(/platform-owner@example\.test|password|tokenHash|permissions/);
  const second = await request(app).get('/api/owner/users?limit=3&page=2').set(ownerAuth());
  expect(second.status).toBe(200);
  expect(new Set([...all.body.data.users, ...second.body.data.users].map((user) => user.id)).size).toBe(6);

  const admins = await request(app).get('/api/owner/users?type=admins').set(ownerAuth());
  expect(admins.body.data.total).toBe(2);
  expect(admins.body.data.users.every((user) => user.role === 'admin')).toBe(true);
  const subusers = await request(app).get('/api/owner/users?type=subusers').set(ownerAuth());
  expect(subusers.body.data.total).toBe(6);
  expect(subusers.body.data.users.every((user) => user.businessAdmin?.id && user.business)).toBe(true);

  const searched = await request(app).get('/api/owner/users?search=SUBSCRIBER%20Staff%20One').set(ownerAuth());
  expect(searched.body.data.total).toBe(1);
  expect(searched.body.data.users[0]).toMatchObject({ business: 'SUBSCRIBER Printers', role: 'staff', status: 'active' });
  expect(searched.body.data.users[0].lastActivity).toBeTruthy();
  await User.updateOne({ _id: business.staff2._id }, { companyName: 'Branch label' });
  const businessSearch = await request(app).get('/api/owner/users?search=SUBSCRIBER%20Printers').set(ownerAuth());
  expect(businessSearch.body.data.total).toBe(4);
  const escaped = await request(app).get('/api/owner/users?search=.*').set(ownerAuth());
  expect(escaped.body.data.total).toBe(0);
  const bounded = await request(app).get('/api/owner/users?page=Infinity&limit=Infinity').set(ownerAuth());
  expect(bounded.body.data).toMatchObject({ page: 1, limit: 25 });
});

test('ordinary business admin cannot read owner user directory', async () => {
  expect((await request(app).get('/api/owner/users').set(auth(other.tokens.admin))).status).toBe(403);
});

test('owner directory distinguishes invited and disabled accounts', async () => {
  await User.updateOne({ _id: other.staff1._id }, { status: 'invited' });
  await User.updateOne({ _id: other.staff2._id }, { isActive: false });
  const response = await request(app).get('/api/owner/users?type=subusers&search=TRIAL').set(ownerAuth());
  const byId = new Map(response.body.data.users.map((entry) => [entry.id, entry]));
  expect(byId.get(String(other.staff1._id)).status).toBe('invited');
  expect(byId.get(String(other.staff2._id)).status).toBe('disabled');
});

test('former owner business detail endpoint is unavailable', async () => {
  expect((await request(app).get('/api/owner/businesses').set(ownerAuth())).status).toBe(404);
});

test('revenue groups by India calendar month and year', async () => {
  const fixedNow = new Date('2027-01-02T03:00:00.000Z').getTime();
  await SubscriptionPurchase.create({
    workspaceKey: `scope:${business.dataScope}`, dataScope: business.dataScope,
    purchasedBy: business.admin._id, packId: 'M12', months: 12, amountPaise: 1678800,
    orderId: 'order_owner_december', status: 'paid', paidAt: new Date('2026-12-31T18:20:00.000Z')
  });
  const overview = await ownerService.overview(fixedNow);
  expect(overview.subscriptions.monthly.find((bucket) => bucket.period === '2026-12').revenuePaise).toBeGreaterThanOrEqual(1678800);
  expect(overview.subscriptions.yearly.find((bucket) => bucket.year === 2026).revenuePaise).toBeGreaterThanOrEqual(1678800);
  expect(overview.subscriptions.packs.yearly).toBe(1);
});
