'use strict';

/**
 * Keeps the job ticket (which is also the sales order) in step with its
 * deliveries. Recomputed from the deliveries every time, so repeating a
 * request or syncing twice gives the same result.
 *
 *   deliveredQuantity  sum of delivered deliveries' quantities. A delivery
 *                      marked delivered without a quantity is the whole
 *                      remaining order.
 *   deliveryState      none | partial | complete
 *   status             a finished ("completed") job becomes "delivered" only
 *                      when delivery is complete; a partially delivered job
 *                      stays Ready to Dispatch. If a delivery is later undone
 *                      the job goes back to "completed".
 */
const Job = require('../models/Job');
const Delivery = require('../models/Delivery');

const orderedQuantity = (job) => {
  const lines = job.orderLines;
  if (Array.isArray(lines) && lines.length) return lines.reduce((s, l) => s + (Number(l.copies) || 0), 0) || 1;
  return Number(job.printSpecs?.quantity) || 1;
};

async function deliveredSoFar(jobId, { excludeId } = {}) {
  const rows = await Delivery.find({ jobId, status: 'delivered', ...(excludeId && { _id: { $ne: excludeId } }) }).select('deliveredQuantity deliveredItems').lean();
  return rows;
}

/** The lines of an order as delivery sees them: one per order line, else one for the whole job. */
function orderedLines(job) {
  const lines = job.orderLines;
  if (Array.isArray(lines) && lines.length) {
    return lines.map((l, key) => ({ key, description: [l.productName, l.workType].filter(Boolean).join(' — ') || `Line ${key + 1}`, ordered: Number(l.copies) || 0, unit: l.unit }));
  }
  return [{ key: 0, description: job.title || 'Whole job', ordered: Number(job.printSpecs?.quantity) || 1, unit: 'pieces' }];
}

/**
 * Ordered / delivered / remaining per line. A delivery that listed its lines
 * counts exactly those; one with only a total fills the lines in order; one
 * with neither (older records) delivered everything that was left.
 */
function lineProgress(job, rows) {
  const lines = orderedLines(job).map((l) => ({ ...l, delivered: 0 }));
  for (const r of rows) {
    if (Array.isArray(r.deliveredItems) && r.deliveredItems.length) {
      for (const it of r.deliveredItems) { const l = lines.find((x) => x.key === Number(it.key)); if (l) l.delivered += Number(it.quantity) || 0; }
    } else if (r.deliveredQuantity !== undefined && r.deliveredQuantity !== null) {
      let left = Number(r.deliveredQuantity) || 0;
      for (const l of lines) { const take = Math.min(left, l.ordered - l.delivered); if (take > 0) { l.delivered += take; left -= take; } }
    } else {
      for (const l of lines) l.delivered = l.ordered;
    }
  }
  return lines.map((l) => ({ ...l, delivered: Math.min(l.delivered, l.ordered), remaining: Math.max(l.ordered - l.delivered, 0) }));
}

async function syncJobDelivery(jobId) {
  const job = await Job.findById(jobId).select('status orderLines printSpecs deliveredQuantity deliveryState').lean();
  if (!job) return null;
  const ordered = orderedQuantity(job);
  const rows = await deliveredSoFar(jobId);
  const wholeOrder = rows.some((r) => r.deliveredQuantity === undefined || r.deliveredQuantity === null);
  const delivered = wholeOrder ? ordered : rows.reduce((s, r) => s + (Number(r.deliveredQuantity) || 0), 0);
  const state = !rows.length ? 'none' : delivered >= ordered ? 'complete' : 'partial';
  const set = { deliveredQuantity: Math.min(delivered, ordered), deliveryState: state };
  if (state === 'complete' && job.status === 'completed') set.status = 'delivered';
  else if (state !== 'complete' && job.status === 'delivered') set.status = 'completed';
  await Job.updateOne({ _id: jobId }, { $set: set });
  return { ordered, ...set };
}

module.exports = { syncJobDelivery, orderedQuantity, deliveredSoFar, orderedLines, lineProgress };
