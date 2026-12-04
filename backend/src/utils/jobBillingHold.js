const mongoose = require('mongoose');
const Job = require('../models/Job');
const { orgScope } = require('./accessScope');

/*
  "Not billed / do not invoice" (Job.billingHold). While a job carries the
  hold, no invoice may be raised for it or linked to it — from the job, the
  invoice form, a quotation conversion or a sales order — until a login with
  "Jobs: Billing Hold" lifts it (routes/jobs.js POST /:id/billing-hold).
*/
const HOLD_CODE = 'JOB_BILLING_HOLD';

const holdBody = (job) => ({
  status: 'error',
  code: HOLD_CODE,
  message: `Job ticket "${job.title || ''}" is marked "Not billed – do not invoice"${job.billingHold?.reason ? ` (${job.billingHold.reason})` : ''}. Someone with the "Jobs: Billing Hold" permission must remove that before it can be invoiced.`,
  details: { jobId: job._id, reason: job.billingHold?.reason || '', setByName: job.billingHold?.setByName || '' }
});

/** The 409 body when `jobId` (of the caller's business) is on hold, else null. */
async function billingHoldProblem(user, jobId) {
  if (!jobId || !mongoose.isValidObjectId(String(jobId))) return null;
  const job = await Job.findOne({ _id: jobId, ...orgScope(user), 'billingHold.active': true }).select('title billingHold').lean();
  return job ? holdBody(job) : null;
}

module.exports = { HOLD_CODE, billingHoldProblem, holdBody };
