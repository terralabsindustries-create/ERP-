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

test('former owner detail endpoints are unavailable', async () => {
  expect((await request(app).get('/api/owner/users').set(ownerAuth())).status).toBe(404);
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
