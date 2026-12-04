const express = require('express');
const mongoose = require('mongoose');
const { body, query } = require('express-validator');
const Invoice = require('../models/Invoice');
const ActivityLog = require('../models/ActivityLog');
const { validate } = require('../middleware/validate');
const { userCan } = require('../middleware/requirePermission');
const { orgScope } = require('../utils/accessScope');
const rules = require('../utils/invoiceApproval');
const { notify } = require('../utils/notify');

/*
  Printing-team review of bills.

    GET  /queue?status=pending|rejected|approved   reviewers ("Invoicing: Approve")
    POST /:id/approve  { note? }                    pending or rejected → approved
    POST /:id/reject   { reason }                   pending → rejected (back to the creator)
    POST /:id/reopen   { reason }                   approved → pending (a second look)
    GET  /:id/history                               anyone who can read the bill's business, reviewers
    GET  /stats?from&to                             admin, managers and accountants only (enforced here)
    GET  /mine?from&to                              designers only: their own bills

  Every decision is stored on the invoice (approval.history) and in the
  activity log. Cancelled bills are not reviewed.
*/
const router = express.Router();

const noGst = (user) => (userCan(user, 'Invoicing (View No GST)') ? {} : { noGst: { $ne: true } });
const reviewerOnly = (req, res, next) =>
  rules.canApprove(req.user)
    ? next()
    : res.status(403).json({ status: 'error', code: 'PERMISSION_DENIED', message: 'Only the printing team ("Invoicing: Approve") can review bills.' });

const day = (v, end) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(v || ''));
  if (!m) return null;
  // India calendar days.
  return new Date(Date.UTC(+m[1], +m[2] - 1, +m[3] + (end ? 1 : 0)) - 330 * 60000);
};
const period = (req) => {
  const from = day(req.query.from);
  const to = day(req.query.to, true);
  return from || to ? { createdAt: { ...(from ? { $gte: from } : {}), ...(to ? { $lt: to } : {}) } } : {};
};
const periodRules = [
  query('from').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Use YYYY-MM-DD'),
  query('to').optional({ values: 'falsy' }).matches(/^\d{4}-\d{2}-\d{2}$/).withMessage('Use YYYY-MM-DD')
];

/** generated / approved / pending / rejected over `match` (cancelled bills are not counted). */
async function counts(match) {
  const rows = await Invoice.aggregate([
    { $match: { $and: [match, { status: { $ne: 'cancelled' } }] } },
    { $group: { _id: { $ifNull: ['$approval.status', 'approved'] }, n: { $sum: 1 } } }
  ]);
  const by = Object.fromEntries(rows.map((r) => [r._id, r.n]));
  const approved = by.approved || 0;
  const pending = by.pending || 0;
  const rejected = by.rejected || 0;
  return { generated: approved + pending + rejected, approved, pending, rejected };
}

router.get('/stats', periodRules, validate, async (req, res) => {
  if (!rules.canSeeApprovalStats(req.user)) {
    return res.status(403).json({ status: 'error', code: 'PERMISSION_DENIED', message: 'Bill approval figures are for accounts, managers and the admin.' });
  }
  try {
    res.json({ status: 'success', data: await counts({ ...orgScope(req.user), ...noGst(req.user), ...period(req) }) });
  } catch (error) {
    console.error('Approval stats error:', error);
    res.status(500).json({ status: 'error', message: 'Could not count the bills' });
  }
});

router.get('/mine', periodRules, validate, async (req, res) => {
  if (!rules.isDesigner(req.user)) {
    return res.status(403).json({ status: 'error', code: 'PERMISSION_DENIED', message: 'These figures are shown to designers.' });
  }
  try {
    res.json({ status: 'success', data: await counts({ ...orgScope(req.user), userId: req.user._id, ...period(req) }) });
  } catch (error) {
    console.error('Designer bill counts error:', error);
    res.status(500).json({ status: 'error', message: 'Could not count your bills' });
  }
});

router.get('/queue', reviewerOnly, [
  query('status').optional().isIn(['pending', 'rejected', 'approved']),
  query('search').optional().isString().trim().isLength({ max: 100 }),
  query('page').optional().isInt({ min: 1 }).toInt(),
  query('limit').optional().isInt({ min: 1, max: 100 }).toInt()
], validate, async (req, res) => {
  try {
    const status = req.query.status || 'pending';
    const page = req.query.page || 1;
    const limit = req.query.limit || 25;
    const match = {
      ...orgScope(req.user),
      ...noGst(req.user),
      status: { $ne: 'cancelled' },
      ...(status === 'approved' ? { $or: [{ 'approval.status': 'approved' }, { 'approval.status': { $exists: false } }] } : { 'approval.status': status })
    };
    if (req.query.search) {
      const rx = new RegExp(req.query.search.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
      match.$and = [{ $or: [{ invoiceNumber: rx }, { customerName: rx }, { jobTitle: rx }] }];
    }
    const [invoices, total] = await Promise.all([
      Invoice.find(match)
        .select('invoiceNumber draftNumber customerName jobId jobTitle invoiceDate totalAmount status paymentStatus approval userId createdAt items.itemName designCharge')
        .populate('userId', 'fullName')
        .sort({ createdAt: status === 'pending' ? 1 : -1 })
        .skip((page - 1) * limit)
        .limit(limit)
        .lean(),
      Invoice.countDocuments(match)
    ]);
    res.json({ status: 'success', data: { invoices, pagination: { page, limit, total } } });
  } catch (error) {
    console.error('Approval queue error:', error);
    res.status(500).json({ status: 'error', message: 'Could not load the bills to review' });
  }
});

const findForReview = (req) =>
  mongoose.isValidObjectId(req.params.id) ? Invoice.findOne({ _id: req.params.id, ...orgScope(req.user), ...noGst(req.user) }) : null;

/** Applies one decision: status change, history entry, activity log. */
async function decide(req, res, { from, to, action, note, verb }) {
  try {
    const invoice = await findForReview(req);
    if (!invoice) return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    if (invoice.status === 'cancelled') return res.status(409).json({ status: 'error', code: 'INVOICE_CANCELLED', message: 'A cancelled bill is not reviewed.' });
    const current = rules.approvalStatus(invoice);
    if (!from.includes(current)) {
      return res.status(409).json({ status: 'error', code: 'APPROVAL_STATE', message: `${invoice.invoiceNumber} is ${current}; it cannot be ${verb} now.`, details: { approvalStatus: current } });
    }
    const now = new Date();
    const who = rules.actor(req.user);
    const history = invoice.approval?.history || [];
    invoice.approval = {
      status: to,
      decidedBy: req.user._id,
      decidedByName: who.byName,
      decidedAt: now,
      note: note || undefined,
      legacy: invoice.approval?.legacy,
      history: [...history, { action, ...who, at: now, note: note || undefined }]
    };
    try {
      await invoice.save();
    } catch (error) {
      if (error.name === 'VersionError') return res.status(409).json({ status: 'error', code: 'INVOICE_CHANGED', message: 'The bill changed while you were reviewing it. Reload and try again.' });
      throw error;
    }
    // Awaited: an approval decision's audit entry must exist when the response is sent.
    await ActivityLog.logActivity({
      action: `Invoice ${verb[0].toUpperCase()}${verb.slice(1)}`,
      description: `${invoice.invoiceNumber} was ${verb} by ${who.byName}${note ? `: ${note}` : ''}`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: who.byName,
      actionType: action === 'rejected' ? 'reject' : action === 'approved' ? 'approve' : 'update',
      severity: 'medium',
      reason: note || undefined,
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch((err) => console.error('Activity log (invoice review) failed:', err.message));
    // The login that made the bill hears the decision (never the reviewer themselves).
    await notify({
      recipients: [invoice.userId],
      actor: req.user,
      type: 'invoice_review',
      title: `${invoice.invoiceNumber} ${verb} by the printing team`,
      message: note || undefined,
      link: `/invoices?q=${encodeURIComponent(invoice.invoiceNumber)}`,
      entityType: 'invoice',
      entityId: invoice._id
    });
    res.json({ status: 'success', message: `${invoice.invoiceNumber} ${verb}`, data: { invoiceId: invoice._id, approval: invoice.approval } });
  } catch (error) {
    console.error('Invoice review error:', error);
    res.status(500).json({ status: 'error', message: 'Could not record the review' });
  }
}

router.post('/:id/approve', reviewerOnly, [body('note').optional({ values: 'falsy' }).isString().trim().isLength({ max: 500 })], validate,
  (req, res) => decide(req, res, { from: ['pending', 'rejected'], to: 'approved', action: 'approved', note: req.body.note, verb: 'approved' }));

router.post('/:id/reject', reviewerOnly, [body('reason').isString().trim().isLength({ min: 3, max: 500 }).withMessage('Say what needs changing (3–500 characters)')], validate,
  (req, res) => decide(req, res, { from: ['pending'], to: 'rejected', action: 'rejected', note: req.body.reason, verb: 'rejected' }));

router.post('/:id/reopen', reviewerOnly, [body('reason').isString().trim().isLength({ min: 3, max: 500 }).withMessage('Say why it needs another look (3–500 characters)')], validate,
  (req, res) => decide(req, res, { from: ['approved'], to: 'pending', action: 'reopened', note: req.body.reason, verb: 'reopened' }));

router.get('/:id/history', async (req, res) => {
  try {
    const { invoiceReadScope } = require('../utils/invoiceScope');
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    const scope = rules.canApprove(req.user) ? orgScope(req.user) : await invoiceReadScope(req.user);
    const invoice = await Invoice.findOne({ $and: [{ _id: req.params.id }, scope, noGst(req.user)] }).select('invoiceNumber approval').lean();
    if (!invoice) return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    res.json({ status: 'success', data: { invoiceNumber: invoice.invoiceNumber, status: rules.approvalStatus(invoice), approval: invoice.approval || null } });
  } catch (error) {
    console.error('Approval history error:', error);
    res.status(500).json({ status: 'error', message: 'Could not load the review history' });
  }
});

module.exports = router;
