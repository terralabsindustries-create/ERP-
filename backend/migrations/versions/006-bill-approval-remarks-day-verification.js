/**
 * 006 — printing-team bill review, remarks, end-of-day verification, job billing hold.
 *
 * Data: every invoice WITHOUT an approval decision gets one saying it was made
 * before the review step and counts as approved (status 'approved', legacy:
 * true, one history entry). The code already treats a missing record as
 * approved, so this only writes that down for the bill counts and the trail;
 * nothing else on the invoice changes. "Without a decision" includes an invoice
 * that the new code re-saved before this ran: Mongoose then stores an empty
 * `approval: { history: [] }`, which has no status. Reversible: down() removes exactly the
 * records it added (legacy: true and only the migration's history entry).
 *
 * Indexes (create only): Invoice approval queue, Remark thread, one
 * CollectionVerification per account per day, Job/Delivery unchanged.
 */
exports.id = '006-bill-approval-remarks-day-verification';
exports.description = 'Mark existing invoices approved (legacy); indexes for bill review, remarks and day verification';
exports.recovery = 'down() unsets approval where approval.legacy is true; indexes can be dropped by name.';

const NOTE = 'Made before the printing-team review step';
// No approval decision yet: no record, null, or only Mongoose's empty { history: [] }.
const UNDECIDED = { 'approval.status': { $exists: false } };

exports.up = async (ctx) => {
  await ctx.updateMany(
    'invoices',
    UNDECIDED,
    { $set: { approval: { status: 'approved', legacy: true, decidedAt: new Date(), decidedByName: 'System', history: [{ action: 'approved', byName: 'System', at: new Date(), note: NOTE }] } } }
  );
  const models = [
    require('../../src/models/Invoice'),
    require('../../src/models/Remark'),
    require('../../src/models/CollectionVerification')
  ];
  for (const Model of models) {
    const existing = await Model.collection.indexes().catch(() => []);
    const names = new Set(existing.map((i) => i.name));
    const missing = Model.schema.indexes().filter(([fields, opts]) => !Object.values(fields).includes('text') && !names.has(opts.name || Object.entries(fields).map(([k, v]) => `${k}_${v}`).join('_')));
    ctx.count(`${Model.modelName}.missingIndexes`, missing.length);
    if (!ctx.dryRun && missing.length) await Model.createIndexes();
  }
};

exports.validate = async (ctx) => {
  const left = await ctx.db.collection('invoices').countDocuments(UNDECIDED);
  return left ? [`${left} invoice(s) still have no approval decision`] : [];
};

exports.down = async (ctx) => {
  await ctx.updateMany('invoices', { 'approval.legacy': true, 'approval.history.0.note': NOTE, 'approval.history.1': { $exists: false } }, { $unset: { approval: '' } });
};
