/*
  "Your job is ready" on WhatsApp (POST /api/jobs/:id/notify-ready).

  Meta delivers free text only inside the 24-hour customer-service window
  (24 hours after the customer's last message to the business). Outside it the
  send call still returns a message ID, and the failure (code 131047,
  "Re-engagement message") arrives later on the status webhook. So:

  - With an approved template chosen in Settings > WhatsApp
    (Settings.jobReadyNotification), the notice goes as that template and
    reaches the customer at any time.
  - Without one it goes as free text, and the result is "accepted", never
    "sent": Carbon does not yet know whether it will be delivered.
  - Every WhatsApp notice is kept on the job (Job.readyNotices) and the
    webhook updates it, so a 131047 failure shows on the job.
*/
const { STARTER_TEMPLATES } = require('../config/whatsappStarterTemplates');

const GRAPH = 'https://graph.facebook.com/v19.0';
const STARTER = STARTER_TEMPLATES.find((t) => t.name === 'job_ready');
/** The values a job-ready template variable can be filled with. */
const CONTEXT_KEYS = ['customerName', 'jobTitle', 'jobNumber', 'businessName'];
const MAX_NOTICES = 10;
const OUTSIDE_WINDOW = '131047';

const mappingObject = (m) => (m instanceof Map ? Object.fromEntries(m) : { ...(m || {}) });

/** The saved template choice, or null when notices go as free text. */
function templateConfig(settings) {
  const c = settings?.jobReadyNotification || {};
  if (!c.metaTemplateName) return null;
  const mapping = mappingObject(c.templateVariableMapping);
  return {
    name: c.metaTemplateName,
    language: c.metaTemplateLanguage || 'en_US',
    mapping: Object.keys(mapping).length ? mapping : (c.metaTemplateName === STARTER.name ? { ...STARTER.mapping } : {})
  };
}

/**
 * Values for the template variables. Meta rejects an empty parameter, so
 * each one falls back to something true rather than blank.
 */
function jobContext(job, customer, company, jobNumber) {
  return {
    customerName: customer?.name || job.customerName || 'Customer',
    jobTitle: job.title || jobNumber,
    jobNumber,
    businessName: company || 'us'
  };
}

const bodyVariableCount = (template) => {
  const body = (template.components || []).find((c) => String(c.type).toUpperCase() === 'BODY');
  return new Set(String(body?.text || '').match(/\{\{(\d+)\}\}/g) || []).size;
};

/**
 * Checks a template choice against the business's Meta account: it must exist
 * in that language, be APPROVED, and every body variable must map to a value
 * Carbon has. Returns { ok, mapping } or { ok: false, status, message }.
 */
async function checkTemplateChoice({ name, language, mapping }, wa) {
  if (!wa?.wabaId || !wa?.accessToken) {
    return { ok: false, status: 400, message: 'Connect WhatsApp Business first (Settings > WhatsApp).' };
  }
  let data;
  try {
    const resp = await fetch(`${GRAPH}/${wa.wabaId}/message_templates?fields=name,status,language,components&limit=200`, {
      headers: { Authorization: `Bearer ${wa.accessToken}` }
    });
    data = await resp.json();
    if (!resp.ok) return { ok: false, status: 502, message: data?.error?.message || 'Meta did not return the template list.' };
  } catch (error) {
    return { ok: false, status: 502, message: `Could not reach Meta: ${error.message}` };
  }
  const sameName = (data.data || []).filter((t) => t.name === name);
  if (!sameName.length) return { ok: false, status: 400, message: `There is no template called "${name}" on this WhatsApp account.` };
  const template = sameName.find((t) => t.language === language);
  if (!template) return { ok: false, status: 400, message: `"${name}" exists only in ${sameName.map((t) => t.language).join(', ')}.` };
  if (template.status !== 'APPROVED') {
    return { ok: false, status: 409, message: `"${name}" is ${String(template.status || 'not approved').toLowerCase()} on Meta. Choose it once Meta approves it.` };
  }
  const count = bodyVariableCount(template);
  const given = mappingObject(mapping);
  const used = Object.keys(given).length ? given : (name === STARTER.name ? { ...STARTER.mapping } : {});
  for (let i = 1; i <= count; i += 1) {
    if (!CONTEXT_KEYS.includes(used[i] || used[String(i)])) {
      return { ok: false, status: 400, message: `Template variable {{${i}}} needs a value: one of ${CONTEXT_KEYS.join(', ')}.` };
    }
  }
  const clean = {};
  for (let i = 1; i <= count; i += 1) clean[String(i)] = used[i] || used[String(i)];
  return { ok: true, mapping: clean, variables: count };
}

/** A record for Job.readyNotices from a send result. */
function noticeFrom(result, { via, template, byName }) {
  const now = new Date();
  return {
    channel: 'whatsapp', via, template: template || undefined, messageId: result.messageId,
    // Meta returning a message ID only means it ACCEPTED the message, for a
    // template as much as for free text: a template can still fail (wrong
    // number, blocked, not on WhatsApp). Only the status webhook moves a
    // notice on to sent, delivered, read or failed (applyStatusToJob).
    status: result.success ? 'accepted' : 'failed',
    failureReason: result.success ? undefined : result.error, at: now, updatedAt: now, byName
  };
}

/** Appends a notice to the job, keeping the last MAX_NOTICES. */
function recordNotice(Job, jobId, notice) {
  return Job.updateOne({ _id: jobId }, { $push: { readyNotices: { $each: [notice], $slice: -MAX_NOTICES } } });
}

/**
 * Applies a Meta status callback to the job notice with that message ID.
 * Returns true when one matched. Statuses only move forward, except that a
 * failure always wins.
 */
async function applyStatusToJob(Job, status) {
  const messageId = status?.id;
  const next = status?.status;
  if (!messageId || !['sent', 'delivered', 'read', 'failed'].includes(next)) return false;
  const job = await Job.findOne({ 'readyNotices.messageId': messageId }, { readyNotices: 1 }).lean();
  if (!job) return false;
  const order = ['accepted', 'sent', 'delivered', 'read'];
  const current = (job.readyNotices || []).find((n) => n.messageId === messageId);
  if (current?.status === 'failed') return true;
  if (next !== 'failed' && order.indexOf(next) <= order.indexOf(current?.status)) return true;
  const err = status.errors?.[0] || {};
  const set = { 'readyNotices.$.status': next, 'readyNotices.$.updatedAt': status.timestamp ? new Date(Number(status.timestamp) * 1000) : new Date() };
  if (next === 'failed') {
    if (err.code !== undefined) set['readyNotices.$.failureCode'] = String(err.code);
    set['readyNotices.$.failureReason'] = String(err.code) === OUTSIDE_WINDOW
      ? 'Not delivered: the customer has not messaged you in the last 24 hours, so WhatsApp allows only an approved template. Choose a "job ready" template in Settings > WhatsApp.'
      : (err.error_data?.details || err.title || err.message || 'WhatsApp could not deliver the message');
  }
  await Job.updateOne({ _id: job._id, 'readyNotices.messageId': messageId }, { $set: set });
  return true;
}

module.exports = { STARTER, CONTEXT_KEYS, OUTSIDE_WINDOW, templateConfig, jobContext, checkTemplateChoice, noticeFrom, recordNotice, applyStatusToJob };
