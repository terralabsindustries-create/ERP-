const { userCan } = require('../middleware/requirePermission');

/*
  The printing team's review of bills (models/Invoice.js `approval`).

  - A bill made by a login without approval rights starts "pending"; one made
    by the admin or a login with "Invoicing: Approve" is approved at once
    (recorded as auto-approved, so the trail shows who and why).
  - Invoices without an approval record (made before this step, or by tools
    that don't set it) count as approved; migration 006 writes that down.
  - Until a bill is approved only reviewers may download or print it; nobody
    may send it to the customer or apply a payment to it.
*/
const APPROVE = 'Invoicing: Approve';
const DOWNLOAD = 'Invoicing: Download PDF';
/** Base roles that see the business's bill approval figures (requirement: Accounts, Managers, Admin). */
const STATS_ROLES = ['admin', 'manager', 'accountant'];

const canApprove = (user) => user?.role === 'admin' || userCan(user, APPROVE);
const approvalStatus = (invoice) => invoice?.approval?.status || 'approved';
const isApproved = (invoice) => approvalStatus(invoice) === 'approved';
const canSeeApprovalStats = (user) => STATS_ROLES.includes(user?.role);
/** A designer login: the designer account type, or a role named like "Designer". */
const isDesigner = (user) => user?.role === 'designer' || /designer/i.test(user?.accessRoleName || '');

const actor = (user) => ({ byId: user._id, byName: user.fullName || user.email || 'Unknown' });

/** The approval a new bill starts with, for the login creating it. */
function initialApproval(user) {
  const now = new Date();
  if (canApprove(user)) {
    return {
      status: 'approved',
      decidedBy: user._id,
      decidedByName: actor(user).byName,
      decidedAt: now,
      history: [{ action: 'auto_approved', ...actor(user), at: now, note: 'Created by a login with approval rights' }]
    };
  }
  return { status: 'pending', history: [{ action: 'submitted', ...actor(user), at: now }] };
}

/** 409 body for an action that needs an approved bill. */
const notApproved = (invoice, what) => ({
  status: 'error',
  code: 'INVOICE_NOT_APPROVED',
  message: `${invoice.invoiceNumber} is ${approvalStatus(invoice) === 'rejected' ? 'rejected' : 'awaiting approval'} by the printing team, so it cannot be ${what} yet.`
});

/**
 * May this login get the PDF / print data of this bill?
 * Needs "Invoicing: Download PDF" (the admin always may); a bill not yet
 * approved only for reviewers. Returns null when allowed, else { status, body }.
 */
function pdfAccessProblem(user, invoice) {
  if (user.role !== 'admin' && !userCan(user, DOWNLOAD)) {
    return { status: 403, body: { status: 'error', code: 'PERMISSION_DENIED', message: 'You do not have permission to download or print bills ("Invoicing: Download PDF").' } };
  }
  if (!isApproved(invoice) && !canApprove(user)) return { status: 409, body: notApproved(invoice, 'downloaded or printed') };
  return null;
}

/** Bills a customer may see or be reminded about: approved, or made before the review step. */
const RELEASED = Object.freeze({ 'approval.status': { $nin: ['pending', 'rejected'] } });

module.exports = { RELEASED, APPROVE, DOWNLOAD, STATS_ROLES, canApprove, approvalStatus, isApproved, canSeeApprovalStats, isDesigner, initialApproval, notApproved, pdfAccessProblem, actor };
