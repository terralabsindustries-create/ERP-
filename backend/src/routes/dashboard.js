const express = require('express');
const { protect } = require('../middleware/auth');
const { userCan } = require('../middleware/requirePermission');
const Job = require('../models/Job');
const Customer = require('../models/Customer');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Inventory = require('../models/Inventory');
const Delivery = require('../models/Delivery');
const AccountTransaction = require('../models/AccountTransaction');
const Settings = require('../models/Settings');
const { settingsOwnerId, businessSettings } = require('../utils/businessSettings');
const { orgScope, orgUserFilter, orgMemberIds } = require('../utils/accessScope');
const { jobScope } = require('../utils/jobAccess');
const { canViewAllStaffData } = require('../utils/dataScopeHelper');
const { accountScope } = require('../utils/accountScope');
const invoiceViews = require('../utils/invoiceViews');

const { READY_FOR_DISPATCH } = require('../utils/jobMetrics');
const router = express.Router();

/*
  Dashboard figures. Every number is counted from real records, and a section
  is only included when the caller's permissions cover those records; the
  others come back as null so the dashboard can leave them out. The `sources`
  map says where each figure comes from, which the dashboard shows on hover.
*/

const ISSUED = { status: { $nin: ['draft', 'cancelled', 'refunded'] } };
const OPEN_JOB = { status: { $nin: ['completed', 'delivered', 'cancelled'] } };

const sum = (Model, match, field) =>
  Model.aggregate([{ $match: match }, { $group: { _id: null, total: { $sum: `$${field}` } } }]).then((r) => Math.round((r[0]?.total || 0) * 100) / 100);

// @route   GET /api/dashboard/stats
// @access  Private (sections depend on permissions)
router.get('/stats', protect, async (req, res) => {
  try {
    const user = req.user;
    // Business days follow India time, including on servers running in UTC.
    const istOffset = 330 * 60 * 1000;
    const istDay = new Date(Date.now() + istOffset).toISOString().slice(0, 10);
    const today = new Date(Date.parse(`${istDay}T00:00:00Z`) - istOffset);
    const tomorrow = new Date(today.getTime() + 864e5);
    const monthStart = new Date(Date.parse(`${istDay.slice(0, 7)}-01T00:00:00Z`) - istOffset);
    const stats = {
      monthlyTarget: null,
      todaysJobs: null,
      urgentJobs: null,
      openJobs: null,
      totalCustomers: null,
      unpaidInvoices: null,
      draftInvoices: null,
      overdueInvoices: null,
      receivables: null,
      invoicedThisMonth: null,
      collectedToday: null,
      cashBalance: null,
      bankBalance: null,
      lowStockItems: null,
      pendingDeliveries: null,
      overdueDeliveries: null,
      overdueDeliveryValue: null,
      readyForDispatch: null
    };
    // Every figure is independent: all of them are read at once.
    const work = [businessSettings(user).then((settings) => (stats.monthlyTarget = settings.monthlyRevenueTarget))];

    if (userCan(user, 'Jobs')) {
      // A designer's counts cover their own job tickets (utils/jobAccess.js).
      const scope = jobScope(user);
      work.push(
        Job.countDocuments({ ...scope, createdAt: { $gte: today, $lt: tomorrow } }).then((n) => (stats.todaysJobs = n)),
        Job.countDocuments({ ...scope, ...OPEN_JOB, priority: 'urgent' }).then((n) => (stats.urgentJobs = n)),
        Job.countDocuments({ ...scope, ...OPEN_JOB }).then((n) => (stats.openJobs = n)),
        // "Awaiting dispatch" is the board's Ready to Dispatch stage (utils/jobMetrics.js),
        // so the dashboard and the production board always show the same number.
        Job.countDocuments({ ...scope, status: { $in: READY_FOR_DISPATCH } }).then((n) => (stats.readyForDispatch = n))
      );
    }

    if (userCan(user, 'Customers')) {
      work.push(Customer.countDocuments({ ...orgScope(user), status: { $ne: 'inactive' } }).then((n) => (stats.totalCustomers = n)));
    }

    if (userCan(user, 'Invoicing')) {
      // The bills the invoice list shows this login, and its "unpaid" rule
      // (utils/invoiceViews.js), so the receivables tile matches the unpaid
      // list it opens: No-GST bills only with that permission, a designer's
      // job bills included, refunded bills not owed.
      const base = await invoiceViews.invoiceListScope(user);
      const unpaid = { $and: [base, invoiceViews.owed()] };
      work.push(
        Invoice.countDocuments({ $and: [base, { status: 'draft' }] }).then((n) => (stats.draftInvoices = n)),
        Invoice.countDocuments(unpaid).then((n) => (stats.unpaidInvoices = n)),
        Invoice.countDocuments({ $and: [base, invoiceViews.overdue()] }).then((n) => (stats.overdueInvoices = n)),
        sum(Invoice, unpaid, 'balanceAmount').then((n) => (stats.receivables = n)),
        sum(Invoice, { $and: [base, ISSUED, { invoiceDate: { $gte: monthStart } }] }, 'totalAmount').then((n) => (stats.invoicedThisMonth = n))
      );
    }

    if (userCan(user, 'Payments')) {
      const scope = !user.dataScope || !canViewAllStaffData(user)
        ? { userId: user._id }
        : { $or: [{ dataScope: user.dataScope }, { userId: { $in: await orgMemberIds(user) } }] };
      work.push(sum(Payment, { $and: [scope, { status: 'completed', paymentDate: { $gte: today, $lt: tomorrow } }] }, 'amount').then((n) => (stats.collectedToday = n)));
    }

    if (userCan(user, 'Accounts')) {
      // Same business-wide ledger and scope as Accounts → balances, including
      // entries kept from logins that were since removed.
      work.push(
        accountScope(user).then((scope) => AccountTransaction.getAccountBalances(scope)).then((rows) => {
          const balanceOf = (type) => rows.find((r) => r.accountType === type || r._id === type)?.balance || 0;
          stats.cashBalance = balanceOf('cash');
          stats.bankBalance = balanceOf('bank');
        })
      );
    }

    if (userCan(user, 'Inventory')) {
      work.push(
        Inventory.countDocuments({ ...orgScope(user), status: 'active', $expr: { $lte: ['$quantity', '$minStockLevel'] } }).then((n) => (stats.lowStockItems = n))
      );
    }

    if (userCan(user, 'Delivery')) {
      work.push(
        orgUserFilter(user).then((scope) => Promise.all([
          Delivery.countDocuments({ ...scope, status: { $in: ['scheduled', 'in_transit'] } }).then((n) => (stats.pendingDeliveries = n)),
          Delivery.countDocuments({ ...scope, ...require('../utils/deliveryRules').overdueFilter() }).then((n) => (stats.overdueDeliveries = n)),
          // Cash still to collect on overdue COD deliveries.
          Delivery.aggregate([{ $match: { ...scope, ...require('../utils/deliveryRules').overdueFilter(), paymentMethod: 'COD' } }, { $group: { _id: null, v: { $sum: '$codAmount' } } }]).then((r) => (stats.overdueDeliveryValue = Math.round((r[0]?.v || 0) * 100) / 100))
        ]))
      );
    }

    await Promise.all(work);

    res.json({
      status: 'success',
      stats,
      sources: {
        todaysJobs: 'Job tickets created today',
        urgentJobs: 'Open job tickets with Rush priority',
        unpaidInvoices: 'Issued invoices with a balance due',
        draftInvoices: 'Saved invoices that have not been issued yet',
        overdueInvoices: 'Issued invoices with a balance due past their due date',
        receivables: 'Sum of balances due on issued invoices',
        invoicedThisMonth: 'Total of invoices issued this month',
        collectedToday: 'Completed payments received today (India time)',
        cashBalance: 'Current cash balance, including earlier receipts and payouts',
        bankBalance: 'Current bank balance, including earlier receipts and payouts',
        lowStockItems: 'Active stock items at or below their minimum level',
        pendingDeliveries: 'Deliveries scheduled or in transit',
        overdueDeliveries: 'Open deliveries whose delivery day has passed (same rule as Dispatch)',
        readyForDispatch: 'Job tickets in the Ready to Dispatch stage (finished, not yet delivered)',
        monthlyTarget: 'Target you set on the dashboard'
      }
    });
  } catch (error) {
    console.error('Dashboard stats error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to fetch dashboard statistics'
    });
  }
});

// @route   PUT /api/dashboard/monthly-target
// @desc    Update the monthly revenue target (stored with this login's settings)
// @access  Private
router.put('/monthly-target', protect, async (req, res) => {
  try {
    const { monthlyTarget } = req.body;
    if (typeof monthlyTarget !== 'number' || monthlyTarget < 0) {
      return res.status(400).json({
        status: 'error',
        message: 'Monthly target must be a valid positive number'
      });
    }

    // The target is the business's, so only people who run it may change it.
    if (!(req.user.role === 'admin' || req.user.role === 'manager' || userCan(req.user, 'Settings: Edit'))) {
      return res.status(403).json({ status: 'error', message: 'Only the owner or a manager can change the monthly target' });
    }
    const settings = await Settings.updateSettings(await settingsOwnerId(req.user), { monthlyRevenueTarget: monthlyTarget });
    res.json({
      status: 'success',
      message: 'Monthly target updated successfully',
      data: { monthlyTarget: settings.monthlyRevenueTarget }
    });
  } catch (error) {
    console.error('❌ Error updating monthly target:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to update monthly target'
    });
  }
});

// @route   GET /api/dashboard/monthly-target
// @access  Private
router.get('/monthly-target', protect, async (req, res) => {
  try {
    const settings = await businessSettings(req.user);
    res.json({ status: 'success', data: { monthlyTarget: settings.monthlyRevenueTarget } });
  } catch (error) {
    console.error('❌ Error fetching monthly target:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to fetch monthly target'
    });
  }
});

module.exports = router;
