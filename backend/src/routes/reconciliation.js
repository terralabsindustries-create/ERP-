const express = require('express');
const mongoose = require('mongoose');
const { protect } = require('../middleware/auth');
const { requirePermission, userCan } = require('../middleware/requirePermission');
const { orgScope } = require('../utils/accessScope');
const { runReconciliation, CHECKS } = require('../services/reconciliation');
const TransactionJournal = require('../models/TransactionJournal');
const Customer = require('../models/Customer');
const { audit } = require('../utils/audit');

const router = express.Router();
router.use(protect);

// GET /api/reconciliation?checks=invoice_payments,customer_balances
// Read only: lists discrepancies for review; changes nothing.
router.get('/', requirePermission('Reconciliation: View'), async (req, res) => {
  try {
    const checks = req.query.checks ? String(req.query.checks).split(',').filter((c) => CHECKS[c]) : undefined;
    const report = await runReconciliation(orgScope(req.user), { checks });
    res.json({ status: 'success', data: report });
  } catch (error) {
    console.error('Reconciliation error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while running reconciliation' });
  }
});

// POST /api/reconciliation/resolve  { action, id, note }
// The only corrections offered here, each explicit and audited:
//   refresh_customer_stats  recompute derived customer totals (customer id)
//   resolve_operation       mark a failed/interrupted operation reviewed (journal id) — note required
// Invoice balances, stock counts and payments are corrected through their own
// permissioned workflows (Correct Balance, Adjust Stock, Payments), never here.
router.post('/resolve', requirePermission('Reconciliation: Resolve'), async (req, res) => {
  try {
    const { action, id, note } = req.body || {};
    if (!mongoose.isValidObjectId(id)) return res.status(400).json({ status: 'error', message: 'A valid id is required' });
    const scope = orgScope(req.user);
    if (action === 'refresh_customer_stats') {
      const customer = await Customer.findOne({ _id: id, ...scope });
      if (!customer) return res.status(404).json({ status: 'error', message: 'Customer not found' });
      const before = { outstandingBalance: customer.outstandingBalance, totalRevenue: customer.totalRevenue, totalSpent: customer.totalSpent };
      await customer.updateStats();
      await audit(req, { action: 'Customer Stats Refreshed (Reconciliation)', entityType: 'customer', entityId: customer._id, entityName: customer.name, actionType: 'correct', protected: true, before, after: { outstandingBalance: customer.outstandingBalance, totalRevenue: customer.totalRevenue, totalSpent: customer.totalSpent }, reason: note || 'Reconciliation refresh' });
      return res.json({ status: 'success', message: 'Customer statistics refreshed' });
    }
    if (action === 'resolve_operation') {
      if (!note || String(note).trim().length < 5) return res.status(400).json({ status: 'error', message: 'Describe what was checked or corrected (at least 5 characters)' });
      const base = scope.dataScope ? { dataScope: scope.dataScope } : { userId: scope.userId };
      const entry = await TransactionJournal.findOneAndUpdate({ _id: id, ...base, status: { $ne: 'resolved' } }, { $set: { status: 'resolved', resolvedBy: req.user._id, resolvedAt: new Date(), resolutionNote: String(note).slice(0, 1000) } }, { new: true });
      if (!entry) return res.status(404).json({ status: 'error', message: 'Open operation not found' });
      await audit(req, { action: 'Failed Operation Resolved', entityType: 'system', entityId: entry._id, entityName: entry.label, actionType: 'correct', protected: true, reason: note, severity: 'high' });
      return res.json({ status: 'success', message: 'Operation marked resolved' });
    }
    return res.status(400).json({ status: 'error', message: 'Unknown action' });
  } catch (error) {
    console.error('Reconciliation resolve error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while resolving' });
  }
});

// POST /api/reconciliation/relink-account { entityType: 'payment'|'account_transaction', entityId, accountId, reason }
// Points a record whose payment account is missing (or another business's) at an
// existing account of THIS business. Never deletes or creates a transaction.
// Needs "Accounts: Correct Balance" (admin always); the reason is mandatory; reconciled
// entries are refused; before/after go to the protected audit log.
router.post('/relink-account', async (req, res) => {
  try {
    const { entityType, entityId, accountId } = req.body || {};
    const reason = String(req.body?.reason || '').trim();
    if (req.user.role !== 'admin' && !userCan(req.user, 'Accounts: Correct Balance')) return res.status(403).json({ status: 'error', code: 'PERMISSION_DENIED', required: 'Accounts: Correct Balance', message: 'You are not allowed to correct account links.' });
    if (!['payment', 'account_transaction'].includes(entityType)) return res.status(400).json({ status: 'error', message: 'Choose a payment or ledger entry' });
    if (!mongoose.isValidObjectId(entityId) || !mongoose.isValidObjectId(accountId)) return res.status(400).json({ status: 'error', message: 'A valid record and account are required' });
    if (reason.length < 5) return res.status(400).json({ status: 'error', code: 'VALIDATION_FAILED', message: 'Say why (at least 5 characters)', errors: [{ path: 'reason', msg: 'Say why (at least 5 characters)' }] });
    const scope = orgScope(req.user);
    const Model = mongoose.model(entityType === 'payment' ? 'Payment' : 'AccountTransaction');
    const row = await Model.findOne({ _id: entityId, ...scope });
    if (!row) return res.status(404).json({ status: 'error', message: 'Record not found' });
    const account = await mongoose.model('PaymentAccount').findOne({ _id: accountId, ...scope }).lean();
    if (!account) return res.status(404).json({ status: 'error', message: 'That account was not found in your business' });
    const currentId = row.paymentAccountId && String(row.paymentAccountId);
    const currentOk = currentId && await mongoose.model('PaymentAccount').exists({ _id: currentId, ...scope });
    if (currentOk) return res.status(409).json({ status: 'error', message: 'This record already points at a valid account; nothing to fix.' });
    if (row.reconciled) return res.status(409).json({ status: 'error', message: 'This entry is part of a bank reconciliation and cannot be re-linked.' });
    const { fitsMethod } = require('../utils/paymentAccounts');
    const method = entityType === 'payment' ? row.paymentMethod : undefined;
    if (method && !fitsMethod(account.kind, method)) return res.status(400).json({ status: 'error', message: `${account.nickname} does not fit a ${String(method).replace('_', ' ')} payment.` });
    if (!account.isActive) return res.status(400).json({ status: 'error', message: `${account.nickname} is inactive.` });
    await Model.updateOne({ _id: row._id }, { $set: { paymentAccountId: account._id } });
    await audit(req, { action: 'Account Link Corrected (Reconciliation)', entityType: entityType === 'payment' ? 'payment' : 'account_transaction', entityId: row._id, entityName: row.receiptNumber || row.paymentId || row.transactionNumber, actionType: 'correct', protected: true, severity: 'high', before: { paymentAccountId: currentId || null }, after: { paymentAccountId: String(account._id), accountName: account.nickname }, reason });
    res.json({ status: 'success', message: `Linked to ${account.nickname}. The amount and date were not changed.` });
  } catch (error) {
    console.error('Relink account error:', error);
    res.status(500).json({ status: 'error', message: 'Could not re-link the record' });
  }
});

// POST /api/reconciliation/review-note { entityType, entityId, note } — records that a finding was looked at; changes no financial record.
router.post('/review-note', async (req, res) => {
  try {
    const { entityType, entityId } = req.body || {};
    const note = String(req.body?.note || '').trim();
    if (!['payment', 'account_transaction'].includes(entityType) || !mongoose.isValidObjectId(entityId)) return res.status(400).json({ status: 'error', message: 'Choose a record' });
    if (note.length < 5) return res.status(400).json({ status: 'error', code: 'VALIDATION_FAILED', message: 'Write what was checked (at least 5 characters)', errors: [{ path: 'note', msg: 'Write what was checked (at least 5 characters)' }] });
    const row = await mongoose.model(entityType === 'payment' ? 'Payment' : 'AccountTransaction').findOne({ _id: entityId, ...orgScope(req.user) }).select('_id paymentId transactionNumber').lean();
    if (!row) return res.status(404).json({ status: 'error', message: 'Record not found' });
    await audit(req, { action: 'Account Finding Reviewed', entityType, entityId: row._id, entityName: row.paymentId || row.transactionNumber, actionType: 'correct', protected: true, reason: note });
    res.json({ status: 'success', message: 'Review noted' });
  } catch (error) {
    res.status(500).json({ status: 'error', message: 'Could not save the note' });
  }
});

// GET /api/reconciliation/audit-trail — account-link corrections and reviews, newest first
router.get('/audit-trail', requirePermission('Reconciliation: View'), async (req, res) => {
  const scope = orgScope(req.user);
  const rows = await require('../models/ActivityLog').find({ ...(scope.dataScope ? { dataScope: scope.dataScope } : { userId: scope.userId }), action: { $in: ['Account Link Corrected (Reconciliation)', 'Account Finding Reviewed'] } }).sort({ createdAt: -1 }).limit(100).select('action entityName performedByName createdAt changes reason').lean();
  res.json({ status: 'success', data: { entries: rows.map((r) => ({ action: r.action, record: r.entityName, by: r.performedByName, at: r.createdAt, before: r.changes?.before, after: r.changes?.after, reason: r.reason })) } });
});

module.exports = router;
