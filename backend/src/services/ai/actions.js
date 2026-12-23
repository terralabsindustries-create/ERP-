const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const mongoose = require('mongoose');
const axios = require('axios');
const { userCan } = require('../../middleware/requirePermission');

/*
  Things the assistant can DO, never on its own: the model proposes one, the
  person is shown exactly what will happen and confirms (button or voice), and
  only then it runs — by calling the app's own API as that person, so every
  rule, permission, validation and audit entry of the normal screens applies.

  The confirm token is signed, expires in 5 minutes, and is bound to the login
  and to the exact parameters shown, so neither the model nor the browser can
  change what was approved.
*/
const secret = () => `${process.env.JWT_SECRET || 'dev_only_jwt_secret_not_for_production'}:ai-action`;
const TTL = '5m';
// A confirmed proposal runs once: replaying the token (double tap, retry) does nothing.
const used = new Map();
const markUsed = (jti) => {
  const now = Date.now();
  for (const [k, exp] of used) if (exp < now) used.delete(k);
  if (used.has(jti)) return false;
  used.set(jti, now + 6 * 60_000);
  return true;
};

const text = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const JOB_STATUSES = ['inquiry', 'quotation_sent', 'quotation_approved', 'design_in_progress', 'design_approved', 'production_ready', 'ready_for_print', 'quality_check', 'completed', 'delivered', 'cancelled'];

const ACTIONS = {
  create_customer: {
    permission: 'Customers: Create & Edit',
    describe: 'Add a customer',
    clean(p) {
      const out = { name: text(p.name, 120), phone: text(p.phone, 20), email: text(p.email, 120), company: text(p.company, 120) };
      if (!out.name) return { error: 'A customer name is needed.' };
      Object.keys(out).forEach((k) => !out[k] && delete out[k]);
      return { params: out };
    },
    details: (p) => [['Name', p.name], ['Company', p.company], ['Phone', p.phone], ['Email', p.email]],
    request: (p) => ({ method: 'post', path: '/api/customers', body: p })
  },
  update_job_status: {
    permission: 'Jobs: Change Status',
    describe: 'Change a job\'s stage',
    clean(p) {
      const jobId = text(p.jobId, 40);
      const status = text(p.status, 40);
      if (!mongoose.isValidObjectId(jobId)) return { error: 'Which job? Look it up first with list_jobs and use its id.' };
      if (!JOB_STATUSES.includes(status)) return { error: `Status must be one of: ${JOB_STATUSES.join(', ')}.` };
      return { params: { jobId, status, jobTitle: text(p.jobTitle, 160) } };
    },
    details: (p) => [['Job', p.jobTitle || p.jobId], ['New stage', String(p.status).replace(/_/g, ' ')]],
    request: (p) => ({ method: 'post', path: `/api/jobs/${p.jobId}/update-status`, body: { status: p.status } })
  }
};

/** Validate a proposal and sign it. Returns { error } or { token, details }. */
function propose(user, action, rawParams) {
  const def = ACTIONS[action];
  if (!def) return { error: 'That action is not available.' };
  if (!userCan(user, def.permission)) return { error: 'This login is not allowed to do that.' };
  const cleaned = def.clean(rawParams || {});
  if (cleaned.error) return { error: cleaned.error };
  const token = jwt.sign({ uid: String(user._id), action, params: cleaned.params, jti: crypto.randomUUID() }, secret(), { expiresIn: TTL, audience: 'ai-action' });
  const details = def.details(cleaned.params).filter(([, v]) => v).map(([label, value]) => ({ label, value: String(value) }));
  return { token, details, title: def.describe };
}

/** Run a confirmed proposal as the caller. `origin` is this server, `authorization` the caller's own bearer token. */
async function execute(user, token, { origin, authorization }) {
  let claims;
  try {
    claims = jwt.verify(token, secret(), { audience: 'ai-action' });
  } catch {
    return { ok: false, message: 'That request expired. Please ask again.' };
  }
  if (claims.uid !== String(user._id)) return { ok: false, message: 'That request belongs to another login.' };
  const def = ACTIONS[claims.action];
  if (!def || !userCan(user, def.permission)) return { ok: false, message: 'This login is not allowed to do that.' };
  if (!markUsed(claims.jti)) return { ok: false, message: 'That was already done.' };

  const { method, path, body } = def.request(claims.params);
  let res;
  try {
    res = await axios.request({ method, url: `${origin}${path}`, data: body, headers: { Authorization: authorization }, timeout: 20_000, validateStatus: () => true });
  } catch (e) {
    return { ok: false, message: 'Could not complete that. Please try again.' };
  }
  if (res.status >= 200 && res.status < 300) return { ok: true, action: claims.action, params: claims.params };
  const detail = res.data?.errors?.[0]?.msg || res.data?.message || 'The app refused that change.';
  return { ok: false, message: detail };
}

module.exports = { ACTIONS, propose, execute };
