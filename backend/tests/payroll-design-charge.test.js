/**
 * Design charge in payroll: shown on the payslip from the linked login's jobs
 * (ex-GST, cancelled excluded), joins the pay only when applied, can be
 * rejected and then applied again, in bulk too, and survives regeneration.
 */
const request = require('supertest');
const app = require('../src/app');
const Employee = require('../src/models/Employee');
const Job = require('../src/models/Job');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org; let emp; let emp2;
const api = {
  post: (u, b) => request(app).post(u).set(auth(org.tokens.admin)).send(b),
  patch: (u, b) => request(app).patch(u).set(auth(org.tokens.admin)).send(b)
};
const MONTH = { month: 6, year: 2027 };
const dc = (amount) => ({ designCharge: { amount, gstRate: 18, totalAmount: amount * 1.18 } });
const mk = (name, linkedUserId) => Employee.create({ name, salary: { basic: 30000 }, linkedUserId, userId: org.admin._id, createdBy: org.admin._id, dataScope: org.dataScope, status: 'active' });

beforeAll(async () => {
  await connectTestDb('payroll_design_charge');
  org = await createOrg('pdc', { staffPermissions: ['Jobs'] });
  const cust = await make.customer(org.admin);
  const inJune = new Date(Date.UTC(2027, 5, 10));
  for (const j of [await make.job(org.staff1, cust, dc(1000)), await make.job(org.staff1, cust, dc(500)), await make.job(org.staff1, cust, { status: 'cancelled', ...dc(9999) })]) {
    await Job.collection.updateOne({ _id: j._id }, { $set: { createdAt: inJune } });
  }
  emp = await mk('Designer', org.staff1._id);
  emp2 = await mk('Designer Two', org.staff2._id);
});
afterAll(disconnectTestDb);

test('design charge shows on generation but is not in the pay until applied', async () => {
  const res = await api.post('/api/hr/payroll/generate', { ...MONTH, employeeId: String(emp._id) });
  const slip = res.body.data.payslips[0];
  expect(slip.designCharge).toMatchObject({ amount: 1500, jobs: 2, decision: 'pending' });
  expect(slip.grossEarnings).toBe(30000);
});

test('apply, reject, then apply again', async () => {
  const slip = (await api.post('/api/hr/payroll/generate', { ...MONTH, employeeId: String(emp._id) })).body.data.payslips[0];
  let r = await api.patch(`/api/hr/payroll/${slip._id}/design-charge`, { decision: 'applied' });
  expect(r.body.data.payslip.grossEarnings).toBe(31500);
  r = await api.patch(`/api/hr/payroll/${slip._id}/design-charge`, { decision: 'rejected' });
  expect(r.body.data.payslip.grossEarnings).toBe(30000);
  r = await api.patch(`/api/hr/payroll/${slip._id}/design-charge`, { decision: 'applied' });
  expect(r.body.data.payslip.netPay).toBe(31500);
  // regenerating keeps the decision
  const again = (await api.post('/api/hr/payroll/generate', { ...MONTH, employeeId: String(emp._id) })).body.data.payslips[0];
  expect(again.designCharge.decision).toBe('applied');
  expect(again.grossEarnings).toBe(31500);
});

test('bulk reject skips payslips with no design charge; paid ones are locked', async () => {
  const slips = (await api.post('/api/hr/payroll/generate', MONTH)).body.data.payslips;
  const ids = slips.map((s) => s._id);
  const r = await api.post('/api/hr/payroll/design-charge/bulk', { ids, decision: 'rejected' });
  expect(r.status).toBe(200);
  expect(r.body.data.payslips).toHaveLength(1);
  expect(r.body.data.skipped[0].reason).toBe('no design charge');
  const mine = slips.find((s) => String(s.employeeId) === String(emp._id));
  await api.patch(`/api/hr/payroll/${mine._id}/pay`, {});
  const locked = await api.patch(`/api/hr/payroll/${mine._id}/design-charge`, { decision: 'applied' });
  expect(locked.status).toBe(400);
});
