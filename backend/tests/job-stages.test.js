/** The business's own production board stages (utils/jobStages.js). */
const request = require('supertest');
const app = require('../src/app');
const Job = require('../src/models/Job');
const { connectTestDb, disconnectTestDb } = require('./helpers/db');
const { createOrg, auth } = require('./helpers/fixtures');
const make = require('./helpers/factories');

let org;
let cust;
const LAMINATION = { key: 'c_lamin1', base: 'quality_check', label: 'Lamination', color: '#22aa66' };

beforeAll(async () => {
  await connectTestDb('jobstages');
  org = await createOrg('js', { staffPermissions: ['Dashboard'] });
  cust = await make.customer(org.admin);
});
afterAll(disconnectTestDb);

const save = (body, token = org.tokens.admin) => request(app).put('/api/settings/job-stages').set(auth(token)).send(body);
const load = (token = org.tokens.admin) => request(app).get('/api/settings/job-stages').set(auth(token));
const move = (job, body) => request(app).post(`/api/jobs/${job._id}/update-status`).set(auth(org.tokens.admin)).send(body);

describe('board stages', () => {
  test('saved names are shared with everyone in the business and nobody else', async () => {
    const res = await save({ stages: [{ key: 'inquiry', label: 'Lead' }, LAMINATION], preProductionLabel: 'Leads', preProductionHidden: true });
    expect(res.status).toBe(200);
    const seen = await load(org.tokens.staff1);
    expect(seen.body.data.preProductionLabel).toBe('Leads');
    expect(seen.body.data.preProductionHidden).toBe(true);
    expect(seen.body.data.stages.map((s) => s.label)).toEqual(['Lead', 'Lamination']);
    const other = await createOrg('jso');
    expect((await load(other.tokens.admin)).body.data.stages).toEqual([]);
  });

  test('only Settings: Edit can change them', async () => {
    expect((await save({ stages: [] }, org.tokens.staff1)).status).toBe(403);
  });

  test('bad stages are refused', async () => {
    for (const stage of [{ key: 'nonsense' }, { ...LAMINATION, label: '' }, { ...LAMINATION, base: 'cancelled' }, { ...LAMINATION, color: 'red' }]) {
      expect((await save({ stages: [stage] })).status).toBe(400);
    }
    expect((await save({ stages: [LAMINATION, LAMINATION] })).status).toBe(400);
  });

  test('a job moves into an added stage, keeps a real status, and leaves it when the status changes', async () => {
    await save({ stages: [LAMINATION] });
    const job = await make.job(org.admin, cust, { status: 'quality_check' });

    expect((await move(job, { status: 'quality_check', boardStage: LAMINATION.key })).status).toBe(200);
    let saved = await Job.findById(job._id);
    expect(saved.status).toBe('quality_check');
    expect(saved.boardStage).toBe(LAMINATION.key);

    const board = await request(app).get('/api/jobs/board').set(auth(org.tokens.admin));
    expect(board.body.data.jobs.find((j) => j._id === String(job._id)).boardStage).toBe(LAMINATION.key);

    expect((await move(job, { status: 'completed' })).status).toBe(200);
    saved = await Job.findById(job._id);
    expect(saved.status).toBe('completed');
    expect(saved.boardStage).toBeUndefined();
  });

  test('a stage cannot be used with another status, or once deleted', async () => {
    const job = await make.job(org.admin, cust, { status: 'quality_check' });
    expect((await move(job, { status: 'completed', boardStage: LAMINATION.key })).status).toBe(400);
    await save({ stages: [] });
    expect((await move(job, { status: 'quality_check', boardStage: LAMINATION.key })).status).toBe(400);
  });

  test('a business can switch proof approval off, and only for itself', async () => {
    const job = await make.job(org.admin, cust, { status: 'design_in_progress' });
    expect((await move(job, { status: 'design_approved' })).body.code).toBe('PROOF_APPROVAL_REQUIRED');

    await save({ stages: [], requireProofApproval: false });
    // Saving the board without the choice keeps it.
    await save({ stages: [] });
    expect((await load()).body.data.requireProofApproval).toBe(false);
    expect((await move(job, { status: 'design_approved' })).status).toBe(200);
    expect((await Job.findById(job._id)).proofExemption?.active).toBeFalsy();
    const created = await request(app).post('/api/jobs').set(auth(org.tokens.admin)).send({ title: 'No proof', customerId: String(cust._id), status: 'ready_for_print' });
    expect(created.status).toBe(201);

    const other = await createOrg('jsp');
    expect((await load(other.tokens.admin)).body.data.requireProofApproval).toBe(true);
  });
});
