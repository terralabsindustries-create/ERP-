const request = require('supertest');
const app = require('../src/app');
const User = require('../src/models/User');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');

let owner;
let other;
const previousIds = process.env.CARBON_OWNER_USER_IDS;

beforeAll(async () => {
  await connectTestDb('owner_overview');
  owner = await createOrg('owner');
  other = await createOrg('other');
  process.env.CARBON_OWNER_USER_IDS = String(owner.admin._id);
  await User.updateOne({ _id: owner.staff1._id }, { lastSeenAt: new Date(), lastLogin: new Date() });
  await User.updateOne({ _id: other.staff1._id }, { isActive: false, lastSeenAt: new Date() });
});

afterAll(async () => {
  if (previousIds === undefined) delete process.env.CARBON_OWNER_USER_IDS;
  else process.env.CARBON_OWNER_USER_IDS = previousIds;
  await disconnectTestDb();
});

test('normal tenant admin cannot read platform data', async () => {
  const response = await request(app).get('/api/owner/overview').set(auth(other.tokens.admin));
  expect(response.status).toBe(403);
});

test('configured owner sees cross-tenant counts without counting disabled users as active', async () => {
  const response = await request(app).get('/api/owner/overview').set(auth(owner.tokens.admin));
  expect(response.status).toBe(200);
  expect(response.body.data.totals.businesses).toBe(2);
  expect(response.body.data.totals.users).toBe(8);
  expect(response.body.data.totals.activeUsers7d).toBe(3);
  expect(response.body.data.businesses.find((b) => b.id === other.dataScope).activeUsers7d).toBe(1);
  expect(response.body.data.businesses.find((b) => b.id === owner.dataScope).activeUsers7d).toBe(2);
});
