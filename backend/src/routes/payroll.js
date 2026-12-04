const express = require('express');
const mongoose = require('mongoose');
const PDFDocument = require('pdfkit');
const Payroll = require('../models/Payroll');
const Employee = require('../models/Employee');
const Attendance = require('../models/Attendance');
const Job = require('../models/Job');
const Settings = require('../models/Settings');
const { settingsOwnerId, businessSettings } = require('../utils/businessSettings');
const AccountTransaction = require('../models/AccountTransaction');
const LeaveRequest = require('../models/LeaveRequest');
const { protect } = require('../middleware/auth');
const { inTransaction } = require('../utils/transactions');
const { resolveMonth } = require('../utils/leavePolicy');
const { audit } = require('../utils/audit');
const { computeStatutory } = require('../utils/statutory');

const router = express.Router();
router.use(protect);

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December'];

function scopeFilter(req, extra = {}) {
  const base = req.user.dataScope
    ? { dataScope: req.user.dataScope }
    : { userId: req.user._id };
  return { ...base, ...extra };
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

// GET /api/hr/payroll?month=&year=&employeeId=&status=
router.get('/', async (req, res) => {
  try {
    const { month, year, employeeId, status } = req.query;
    const filter = scopeFilter(req);
    if (month) filter.month = Number(month);
    if (year) filter.year = Number(year);
    if (employeeId) filter.employeeId = employeeId;
    if (status && status !== 'all') filter.status = status;

    const payslips = await Payroll.find(filter)
      .populate('employeeId', 'name employeeCode designation department bankDetails')
      .sort({ year: -1, month: -1, employeeName: 1 });

    res.json({ status: 'success', data: { payslips } });
  } catch (error) {
    console.error('List payroll error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while fetching payroll' });
  }
});

// GET /api/hr/payroll/stats/summary?month=&year=
router.get('/stats/summary', async (req, res) => {
  try {
    const filter = scopeFilter(req);
    if (req.query.month) filter.month = Number(req.query.month);
    if (req.query.year) filter.year = Number(req.query.year);

    const payslips = await Payroll.find(filter);
    const totalNet = payslips.reduce((s, p) => s + (p.netPay || 0), 0);
    const totalGross = payslips.reduce((s, p) => s + (p.grossEarnings || 0), 0);
    const paid = payslips.filter(p => p.status === 'paid');

    res.json({
      status: 'success',
      data: {
        count: payslips.length,
        totalNet: round2(totalNet),
        totalGross: round2(totalGross),
        paidCount: paid.length,
        pendingCount: payslips.length - paid.length,
        paidAmount: round2(paid.reduce((s, p) => s + (p.netPay || 0), 0))
      }
    });
  } catch (error) {
    console.error('Payroll summary error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while building payroll summary' });
  }
});

// POST /api/hr/payroll/generate  body: { month, year, employeeId? }
router.post('/generate', async (req, res) => {
  try {
    const month = Number(req.body.month);
    const year = Number(req.body.year);
    if (!month || !year || month < 1 || month > 12) {
      return res.status(400).json({ status: 'error', message: 'Valid month (1-12) and year are required' });
    }

    const empFilter = scopeFilter(req, { status: 'active' });
    // All active employees, one (employeeId) or several (employeeIds).
    const picked = [...new Set([...(Array.isArray(req.body.employeeIds) ? req.body.employeeIds : []), ...(req.body.employeeId ? [req.body.employeeId] : [])].map(String))];
    if (picked.some((id) => !mongoose.isValidObjectId(id))) {
      return res.status(400).json({ status: 'error', message: 'One of the selected employees is not valid' });
    }
    if (picked.length) empFilter._id = { $in: picked };
    const employees = await Employee.find(empFilter);
    if (picked.length) {
      const found = new Set(employees.map((e) => String(e._id)));
      const missing = picked.filter((id) => !found.has(id));
      if (missing.length) {
        return res.status(400).json({ status: 'error', message: `${missing.length} selected employee(s) were not found or are not active. Nothing was generated.` });
      }
    }
    if (!employees.length) {
      return res.status(400).json({ status: 'error', message: 'No active employees found to generate payroll' });
    }

    const workingDays = new Date(year, month, 0).getDate(); // calendar days in month
    const start = new Date(Date.UTC(year, month - 1, 1));
    const end = new Date(Date.UTC(year, month, 1));

    // Attendance marks and approved leave, each day counted once
    // (utils/leavePolicy.js has the paid / unpaid leave rules).
    const [attendance, leaves] = await Promise.all([
      Attendance.find(scopeFilter(req, { date: { $gte: start, $lt: end } })).select('employeeId date status').lean(),
      LeaveRequest.find(scopeFilter(req, { status: 'approved', fromDate: { $lt: end }, toDate: { $gte: start } })).select('employeeId leaveType fromDate toDate days status').lean()
    ]);
    const dayCounts = resolveMonth({ attendance, leaves, start, end });
    const review = [];

    // Design charge (without GST) on non-cancelled jobs each linked login created this month.
    const loginIds = employees.map((e) => e.linkedUserId).filter(Boolean);
    const designByLogin = new Map();
    if (loginIds.length) {
      const rows = await Job.aggregate([
        { $match: { userId: { $in: loginIds }, status: { $ne: 'cancelled' }, 'designCharge.amount': { $gt: 0 }, createdAt: { $gte: start, $lt: end } } },
        { $group: { _id: '$userId', amount: { $sum: '$designCharge.amount' }, jobs: { $sum: 1 } } }
      ]);
      rows.forEach((r) => designByLogin.set(String(r._id), { amount: round2(r.amount), jobs: r.jobs }));
    }

    const own = { createdBy: req.user._id, userId: req.user._id };
    if (req.user.dataScope) own.dataScope = req.user.dataScope;

    const results = [];
    let skipped = 0;
    // A payslip of ₹0 is not a payslip: employees with no salary set are left
    // out and named, so the salary can be filled in and payroll run again.
    const noSalary = [];

    for (const emp of employees) {
      // Don't overwrite an already-paid payslip
      const existing = await Payroll.findOne(scopeFilter(req, { employeeId: emp._id, month, year }));
      if (existing && existing.status === 'paid') { skipped++; continue; }

      const s = emp.salary || {};
      const d = emp.deductions || {};
      const gross = (s.basic || 0) + (s.hra || 0) + (s.allowances || 0) + (s.specialAllowance || 0);
      if (!(gross > 0)) { noSalary.push(emp.name); continue; }

      const days = dayCounts.get(String(emp._id)) || { lopDays: 0, unpaidLeaveDays: 0, review: [] };
      const lopDays = days.lopDays;
      if (days.review.length) review.push({ employeeId: emp._id, employeeName: emp.name, notes: days.review });
      const paidDays = Math.max(0, workingDays - lopDays);
      const perDay = workingDays > 0 ? gross / workingDays : 0;
      const lopAmount = round2(perDay * lopDays);

      // PF / ESI: worked out from earned wages for employees opted in; a figure
      // a person set by hand on an unpaid payslip is kept (the override flag).
      const ratio = workingDays > 0 ? Math.max(0, paidDays) / workingDays : 1;
      const earnedOf = Object.fromEntries(Object.entries({ basic: s.basic, hra: s.hra, allowances: s.allowances, specialAllowance: s.specialAllowance }).map(([k, v]) => [k, (v || 0) * ratio]));
      const statutory = {
        result: computeStatutory({ employee: emp, earned: earnedOf, grossFull: gross, paidDays, asOf: new Date(Date.UTC(year, month - 1, 1)) }),
        pfAuto: !!emp.statutory?.pfApplicable,
        esiAuto: !!emp.statutory?.esiApplicable
      };
      const kept = existing?.statutory?.manualOverride;
      if (kept?.pf) { statutory.pfAuto = false; }
      if (kept?.esi) { statutory.esiAuto = false; }

      // Keep an earlier apply / reject decision when payroll is regenerated.
      const dc = (emp.linkedUserId && designByLogin.get(String(emp.linkedUserId))) || { amount: 0, jobs: 0 };
      const dcDecision = existing?.designCharge?.decision || 'pending';
      const dcApplied = dc.amount > 0 && dcDecision === 'applied';

      const payslipData = {
        employeeId: emp._id,
        employeeName: emp.name,
        employeeCode: emp.employeeCode,
        designation: emp.designation,
        month,
        year,
        periodLabel: `${MONTHS[month - 1]} ${year}`,
        earnings: {
          basic: s.basic || 0,
          hra: s.hra || 0,
          allowances: s.allowances || 0,
          specialAllowance: s.specialAllowance || 0,
          overtime: 0,
          bonus: 0,
          designCharge: dcApplied ? dc.amount : 0
        },
        designCharge: { amount: dc.amount, jobs: dc.jobs, decision: dc.amount > 0 ? dcDecision : 'pending', ...(existing?.designCharge?.decidedAt ? { decidedAt: existing.designCharge.decidedAt } : {}) },
        deductions: {
          pf: statutory.pfAuto ? statutory.result.employee.pf : (d.pf || 0),
          professionalTax: d.professionalTax || 0,
          esi: statutory.esiAuto ? statutory.result.employee.esi : (d.esi || 0),
          loan: 0,
          lop: lopAmount,
          other: d.other || 0
        },
        employerContributions: statutory.result.employer,
        statutory: {
          configEffectiveFrom: statutory.result.configEffectiveFrom,
          pfWage: statutory.result.basis.pfWage,
          esiWage: statutory.result.basis.esiWage,
          notes: statutory.result.notes,
          unverified: statutory.result.unverified,
          manualOverride: { pf: false, esi: false }
        },
        workingDays,
        paidDays: round2(paidDays),
        lopDays: round2(lopDays),
        status: 'generated',
        ...own
      };
      if (kept?.pf) { payslipData.deductions.pf = existing.deductions.pf; payslipData.statutory.manualOverride.pf = true; }
      if (kept?.esi) { payslipData.deductions.esi = existing.deductions.esi; payslipData.statutory.manualOverride.esi = true; }

      let payslip;
      if (existing) {
        // Only while it is still unpaid: a payslip marked paid in the meantime
        // keeps the amounts its salary expense was recorded with.
        const computed = new Payroll(payslipData).recompute().toObject({ depopulate: true, virtuals: false });
        const fields = Object.fromEntries(Object.keys(payslipData).concat(['grossEarnings', 'totalDeductions', 'netPay']).map((k) => [k, computed[k]]));
        payslip = await Payroll.findOneAndUpdate({ _id: existing._id, status: { $ne: 'paid' } }, { $set: fields }, { new: true });
        if (!payslip) { skipped++; continue; }
      } else {
        payslip = new Payroll(payslipData);
        payslip.recompute();
        try {
          payslip = await payslip.save();
        } catch (error) {
          // A simultaneous run already created this employee's payslip for the period.
          if (error?.code === 11000) { skipped++; continue; }
          throw error;
        }
      }
      results.push(payslip);
    }

    if (!results.length && !skipped && noSalary.length) {
      return res.status(400).json({
        status: 'error',
        message: `No payslips generated: ${noSalary.join(', ')} ${noSalary.length === 1 ? 'has' : 'have'} no salary set. Add it on the Employees page first.`
      });
    }

    for (const p of results) {
      audit(req, { action: 'Payslip Generated', entityType: 'payroll', entityId: p._id, entityName: `${p.employeeName || ''} ${p.periodLabel || ''}`.trim(), actionType: 'create', after: { netPay: p.netPay, grossEarnings: p.grossEarnings, totalDeductions: p.totalDeductions, status: p.status } });
    }
    res.json({
      status: 'success',
      message: `Payroll generated for ${results.length} employee(s)${skipped ? `, ${skipped} already paid (skipped)` : ''}${noSalary.length ? `, ${noSalary.length} without a salary left out` : ''}${review.length ? `. ${review.length} need a leave decision — no pay was deducted for those days` : ''}`,
      data: { payslips: results, generated: results.length, skipped, noSalary, leaveReview: review }
    });
  } catch (error) {
    console.error('Generate payroll error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while generating payroll', error: error.message });
  }
});

// Apply or reject the design charge on payslips. Allowed again after a
// rejection (or an apply) for as long as the payslip is unpaid.
async function decideDesignCharge(req, ids, decision) {
  const payslips = await Payroll.find(scopeFilter(req, { _id: { $in: ids } }));
  const changed = [];
  const skipped = [];
  for (const payslip of payslips) {
    const amount = payslip.designCharge?.amount || 0;
    if (payslip.status === 'paid') { skipped.push({ id: payslip._id, name: payslip.employeeName, reason: 'already paid' }); continue; }
    if (!(amount > 0)) { skipped.push({ id: payslip._id, name: payslip.employeeName, reason: 'no design charge' }); continue; }
    payslip.set('designCharge.decision', decision);
    payslip.set('designCharge.decidedAt', new Date());
    payslip.set('earnings.designCharge', decision === 'applied' ? amount : 0);
    payslip.recompute();
    const saved = await Payroll.findOneAndUpdate(
      { _id: payslip._id, status: { $ne: 'paid' } },
      { $set: { 'designCharge.decision': decision, 'designCharge.decidedAt': payslip.designCharge.decidedAt, 'earnings.designCharge': payslip.earnings.designCharge, grossEarnings: payslip.grossEarnings, totalDeductions: payslip.totalDeductions, netPay: payslip.netPay } },
      { new: true }
    );
    if (!saved) { skipped.push({ id: payslip._id, name: payslip.employeeName, reason: 'paid in the meantime' }); continue; }
    changed.push(saved);
    audit(req, { action: `Design Charge ${decision === 'applied' ? 'Applied' : decision === 'rejected' ? 'Rejected' : 'Reset'}`, entityType: 'payroll', entityId: saved._id, entityName: `${saved.employeeName || ''} ${saved.periodLabel || ''}`.trim(), actionType: 'update', after: { designCharge: amount, decision, netPay: saved.netPay }, severity: 'high' });
  }
  return { changed, skipped };
}

const DECISIONS = ['pending', 'applied', 'rejected'];

// POST /api/hr/payroll/design-charge/bulk  { ids: [payslipId], decision } - apply or reject for many
router.post('/design-charge/bulk', async (req, res) => {
  try {
    const ids = Array.isArray(req.body.ids) ? req.body.ids.map(String) : [];
    if (!ids.length || ids.some((id) => !mongoose.isValidObjectId(id))) return res.status(400).json({ status: 'error', message: 'Choose at least one payslip' });
    if (!DECISIONS.includes(req.body.decision)) return res.status(400).json({ status: 'error', message: 'Decision must be applied, rejected or pending' });
    const { changed, skipped } = await decideDesignCharge(req, ids, req.body.decision);
    res.json({ status: 'success', message: `Design charge ${req.body.decision} on ${changed.length} payslip(s)${skipped.length ? `, ${skipped.length} left as they were` : ''}`, data: { payslips: changed, skipped } });
  } catch (error) {
    console.error('Bulk design charge error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while updating design charges' });
  }
});

// PATCH /api/hr/payroll/:id/design-charge  { decision: 'applied' | 'rejected' | 'pending' }
router.patch('/:id/design-charge', async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Payslip not found' });
    if (!DECISIONS.includes(req.body.decision)) return res.status(400).json({ status: 'error', message: 'Decision must be applied, rejected or pending' });
    const { changed, skipped } = await decideDesignCharge(req, [req.params.id], req.body.decision);
    if (!changed.length) {
      const why = skipped[0]?.reason;
      return res.status(why ? 400 : 404).json({ status: 'error', message: why ? `Design charge not changed: ${why}` : 'Payslip not found' });
    }
    res.json({ status: 'success', message: `Design charge ${req.body.decision}`, data: { payslip: changed[0] } });
  } catch (error) {
    console.error('Design charge decision error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while updating the design charge' });
  }
});

// PUT /api/hr/payroll/:id - adjust earnings/deductions and recompute
router.put('/:id', async (req, res) => {
  try {
    const payslip = await Payroll.findOne(scopeFilter(req, { _id: req.params.id }));
    if (!payslip) return res.status(404).json({ status: 'error', message: 'Payslip not found' });
    if (payslip.status === 'paid') {
      return res.status(400).json({ status: 'error', message: 'Cannot edit a payslip that is already paid' });
    }

    const beforeSnap = { earnings: payslip.earnings?.toObject ? payslip.earnings.toObject() : payslip.earnings, deductions: payslip.deductions?.toObject ? payslip.deductions.toObject() : payslip.deductions, netPay: payslip.netPay };
    if (req.body.earnings) {
      Object.keys(req.body.earnings).filter(k => k !== 'designCharge').forEach(k => { payslip.earnings[k] = Number(req.body.earnings[k]) || 0; });
      payslip.markModified('earnings');
    }
    if (req.body.deductions) {
      const was = { pf: payslip.deductions?.pf || 0, esi: payslip.deductions?.esi || 0 };
      Object.keys(req.body.deductions).forEach(k => { payslip.deductions[k] = Number(req.body.deductions[k]) || 0; });
      payslip.markModified('deductions');
      // A hand-set PF / ESI is flagged so regenerating does not overwrite it.
      for (const k of ['pf', 'esi']) {
        if (req.body.deductions[k] !== undefined && (Number(req.body.deductions[k]) || 0) !== was[k]) {
          if (!(req.body.reason || req.body.notes)) {
            return res.status(400).json({ status: 'error', message: `Give a reason for changing the ${k.toUpperCase()} amount by hand` });
          }
          payslip.set(`statutory.manualOverride.${k}`, true);
        }
      }
    }
    if (req.body.notes !== undefined) payslip.notes = req.body.notes;
    if (req.body.paidDays !== undefined) payslip.paidDays = req.body.paidDays;
    if (req.body.lopDays !== undefined) payslip.lopDays = req.body.lopDays;

    payslip.recompute();
    // Lands only on the payslip as read and while it is unpaid, so an edit
    // racing "mark paid" cannot change a paid payslip's amounts.
    const saved = await Payroll.findOneAndUpdate(
      { _id: payslip._id, status: { $ne: 'paid' }, updatedAt: payslip.updatedAt },
      { $set: {
        earnings: payslip.earnings, deductions: payslip.deductions, notes: payslip.notes,
        paidDays: payslip.paidDays, lopDays: payslip.lopDays, statutory: payslip.statutory,
        grossEarnings: payslip.grossEarnings, totalDeductions: payslip.totalDeductions, netPay: payslip.netPay
      } },
      { new: true, runValidators: true }
    );
    if (!saved) return res.status(409).json({ status: 'error', message: 'The payslip changed or was paid while saving. Refresh and try again.' });

    audit(req, { action: 'Payslip Adjusted', entityType: 'payroll', entityId: saved._id, entityName: `${saved.employeeName || ''} ${saved.periodLabel || ''}`.trim(), actionType: 'update', before: beforeSnap, after: { earnings: saved.earnings, deductions: saved.deductions, netPay: saved.netPay }, reason: req.body.reason || req.body.notes, severity: 'high' });
    res.json({ status: 'success', message: 'Payslip updated', data: { payslip: saved } });
  } catch (error) {
    console.error('Update payslip error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while updating payslip', error: error.message });
  }
});

/*
  Marking a payslip paid and recording its salary expense in Accounts happen
  together, once.

  The payslip is claimed first: one write moves it from unpaid to paid, only
  on the version that was read (same net pay). Of two requests at the same
  moment one wins; the other finds it paid and answers with it — no second
  expense. The winner then writes the expense, which is linked to the payslip
  (sourcePayrollId, a unique index). If the expense cannot be written the
  payslip goes back to unpaid and the request fails, so a retry starts clean.
  With transactions both writes are one transaction; on a standalone MongoDB
  the claim is undone (utils/transactions.js).
*/
const PAY_METHODS = { 'bank-transfer': 'bank_transfer', cash: 'cash', cheque: 'cheque', upi: 'upi' };
class PayslipChanged extends Error {}

const salaryExpense = (payslip, user) => {
  const paymentMethod = PAY_METHODS[payslip.paymentMethod] || 'bank_transfer';
  return {
    transactionType: 'expense',
    category: 'Salaries',
    amount: payslip.netPay,
    description: `Salary - ${payslip.employeeName || 'Employee'} (${payslip.periodLabel || ''})`.trim(),
    postedAt: payslip.paidDate,
    paymentMethod,
    accountType: paymentMethod === 'cash' ? 'cash' : 'bank',
    accountName: 'Payroll',
    reference: payslip.employeeCode || '',
    status: 'completed',
    sourcePayrollId: payslip._id,
    userId: user._id,
    dataScope: payslip.dataScope || user.dataScope
  };
};

// PATCH /api/hr/payroll/:id/pay  { paidDate?, paymentMethod? } - mark paid and record the salary expense
router.patch('/:id/pay', async (req, res) => {
  const paidDate = req.body.paidDate ? new Date(req.body.paidDate) : new Date();
  if (Number.isNaN(paidDate.getTime())) return res.status(400).json({ status: 'error', message: 'Invalid payment date' });
  if (req.body.paymentMethod && !PAY_METHODS[req.body.paymentMethod]) return res.status(400).json({ status: 'error', message: 'Invalid payment method' });
  if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Payslip not found' });
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const payslip = await Payroll.findOne(scopeFilter(req, { _id: req.params.id })).lean();
      if (!payslip) return res.status(404).json({ status: 'error', message: 'Payslip not found' });
      // Already paid (a retry, or another request won): nothing more to record.
      if (payslip.status === 'paid') {
        return res.json({ status: 'success', message: 'Payslip is already paid', data: { payslip: await Payroll.findById(payslip._id), alreadyPaid: true } });
      }
      const paymentMethod = req.body.paymentMethod || payslip.paymentMethod || 'bank-transfer';
      try {
        const paid = await inTransaction(async ({ session, onUndo }) => {
          const claimed = await Payroll.findOneAndUpdate(
            { _id: payslip._id, status: payslip.status, netPay: payslip.netPay },
            { $set: { status: 'paid', paidDate, paymentMethod } },
            { new: true, session }
          );
          if (!claimed) throw new PayslipChanged();
          const unpaid = { status: payslip.status, paymentMethod: payslip.paymentMethod || '' };
          onUndo(() => Payroll.updateOne(
            { _id: payslip._id, status: 'paid', paidDate },
            payslip.paidDate ? { $set: { ...unpaid, paidDate: payslip.paidDate } } : { $set: unpaid, $unset: { paidDate: '' } }
          ));

          if (claimed.netPay > 0) {
            const data = salaryExpense(claimed, req.user);
            // An expense left by an earlier attempt whose undo failed is reused, not doubled.
            const orphan = await AccountTransaction.findOne({ sourcePayrollId: claimed._id }).session(session).lean();
            if (orphan?.reconciled) throw Object.assign(new Error('This payslip has a reconciled salary entry in Accounts. Undo that reconciliation first.'), { status: 409 });
            if (orphan) {
              await AccountTransaction.updateOne({ _id: orphan._id }, { $set: data }, { session, runValidators: true });
              onUndo(() => AccountTransaction.replaceOne({ _id: orphan._id }, orphan));
            } else {
              const [expense] = await AccountTransaction.create([data], { session });
              onUndo(() => AccountTransaction.deleteOne({ _id: expense._id }));
            }
          }
          return claimed;
        }, { label: 'Payslip payment' });
        audit(req, { action: 'Payslip Paid', entityType: 'payroll', entityId: paid._id, entityName: `${paid.employeeName || ''} ${paid.periodLabel || ''}`.trim(), actionType: 'update', before: { status: payslip.status }, after: { status: 'paid', netPay: paid.netPay, paymentMethod: paid.paymentMethod }, severity: 'high' });
        return res.json({ status: 'success', message: 'Payslip marked as paid', data: { payslip: paid } });
      } catch (error) {
        if (error instanceof PayslipChanged) continue; // read it again: paid by another request, or edited
        throw error;
      }
    }
    return res.status(409).json({ status: 'error', message: 'The payslip changed while paying. Refresh and try again.' });
  } catch (error) {
    if (error.status === 409) return res.status(409).json({ status: 'error', message: error.message });
    console.error('Mark paid error:', error);
    res.status(500).json({ status: 'error', message: 'The payslip was not marked paid: its salary expense could not be recorded. Try again.' });
  }
});

// DELETE /api/hr/payroll/:id
router.delete('/:id', async (req, res) => {
  try {
    const payslip = await Payroll.findOne(scopeFilter(req, { _id: req.params.id }));
    if (!payslip) return res.status(404).json({ status: 'error', message: 'Payslip not found' });
    if (payslip.status === 'paid') {
      return res.status(409).json({ status: 'error', message: 'A paid payslip cannot be deleted while its salary expense remains in Accounts' });
    }
    const removed = await Payroll.deleteOne({ _id: payslip._id, status: { $ne: 'paid' } });
    if (!removed.deletedCount) return res.status(409).json({ status: 'error', message: 'The payslip was paid in the meantime, so it was not deleted' });
    // An unpaid payslip has no salary expense; drop one left by a failed undo.
    await AccountTransaction.deleteMany({ sourcePayrollId: payslip._id, reconciled: { $ne: true } });
    audit(req, { action: 'Payslip Deleted', entityType: 'payroll', entityId: payslip._id, entityName: `${payslip.employeeName || ''} ${payslip.periodLabel || ''}`.trim(), actionType: 'delete', before: { status: payslip.status, netPay: payslip.netPay }, reason: req.body?.reason, severity: 'high' });
    res.json({ status: 'success', message: 'Payslip deleted' });
  } catch (error) {
    console.error('Delete payslip error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while deleting payslip' });
  }
});

// GET /api/hr/payroll/:id/payslip - PDF download
router.get('/:id/payslip', async (req, res) => {
  try {
    const payslip = await Payroll.findOne(scopeFilter(req, { _id: req.params.id }))
      .populate('employeeId', 'name employeeCode designation department dateOfJoining bankDetails panNumber aadhaarNumber pfNumber');
    if (!payslip) return res.status(404).json({ status: 'error', message: 'Payslip not found' });

    const settings = await businessSettings(req.user);
    const pdfBuffer = await buildPayslipPDF(payslip, settings);

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Payslip_${payslip.employeeCode || 'EMP'}_${payslip.month}_${payslip.year}.pdf"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);
  } catch (error) {
    console.error('Payslip PDF error:', error);
    res.status(500).json({ status: 'error', message: 'Failed to generate payslip: ' + error.message });
  }
});

// ----- Payslip PDF builder (self-contained, PDFKit) — SynX style -----
function decodePayslipLogo(logo) {
  try {
    if (!logo || typeof logo !== 'string') return null;
    const m = logo.match(/^data:image\/(png|jpe?g);base64,(.+)$/i);
    return m ? Buffer.from(m[2], 'base64') : null;
  } catch (e) { return null; }
}

const MON3 = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

function buildPayslipPDF(payslip, settings) {
  return new Promise((resolve, reject) => {
    try {
      const doc = new PDFDocument({ size: 'A4', margin: 40 });
      const chunks = [];
      doc.on('data', c => chunks.push(c));
      doc.on('end', () => resolve(Buffer.concat(chunks)));
      doc.on('error', reject);

      const currency = settings.currency || 'INR';
      const num = n => Math.round(Number(n) || 0).toLocaleString('en-IN');
      const margin = 40;
      const pageW = doc.page.width;
      const right = pageW - margin;
      const contentW = right - margin;

      const NAVY = '#22313f', TEAL = '#1aa179', DARK = '#333333', GREY = '#8a8a8a',
        LINE = '#d9d9d9', GREENHDR = '#8ad19a', RED = '#c0392b', DIVIDER = '#9b6dd1';

      const emp = payslip.employeeId || {};
      const e = payslip.earnings || {};
      const d = payslip.deductions || {};
      const bd = emp.bankDetails || {};

      const gradientBand = (yy, h) => {
        const g = doc.linearGradient(margin, yy, right, yy);
        g.stop(0, '#8ad98f').stop(0.5, '#86c9a8').stop(1, '#83b8e6');
        doc.rect(margin, yy, contentW, h).fill(g);
      };

      // ---------- HEADER ----------
      let y = margin;
      const logoBuf = decodePayslipLogo(settings.companyLogo);
      if (logoBuf) {
        try { doc.image(logoBuf, margin, y + 2, { fit: [78, 38] }); } catch (err) { /* ignore */ }
      }
      // vertical divider after logo
      doc.moveTo(margin + 95, y).lineTo(margin + 95, y + 40).strokeColor(DIVIDER).lineWidth(2).stroke();

      doc.fontSize(13).font('Helvetica-Bold').fillColor(NAVY)
        .text((settings.companyName || 'Company').toUpperCase(), margin, y + 6, { width: contentW, align: 'center' });
      const addr = settings.companyAddress || {};
      const addrLine = [addr.street, addr.city, addr.state, addr.country, addr.zipCode].filter(Boolean).join(', ');
      doc.fontSize(7.5).font('Helvetica').fillColor(GREY)
        .text(addrLine, margin, doc.y + 1, { width: contentW, align: 'center' });
      y = Math.max(y + 46, doc.y + 6);

      // ---------- TITLE BANDS ----------
      gradientBand(y, 10);
      y += 10 + 16;
      const period = `${MON3[payslip.month - 1] || ''}-${payslip.year}`;
      doc.fontSize(12).font('Helvetica-Bold').fillColor(NAVY)
        .text(`PAYSLIP FOR THE MONTH ${period}`, margin, y, { width: contentW, align: 'center' });
      y = doc.y + 8;
      gradientBand(y, 3);
      y += 3 + 16;

      // ---------- EMPLOYEE DETAILS (3 columns) ----------
      const colX = [margin, margin + contentW * 0.40, margin + contentW * 0.74];
      const detW = [contentW * 0.40 - 8, contentW * 0.34 - 8, contentW * 0.26];
      const kv = (ci, label, value, yy) => {
        doc.fontSize(8.5).font('Helvetica-Bold').fillColor(NAVY)
          .text(label + ' ', colX[ci], yy, { width: detW[ci], continued: true });
        doc.font('Helvetica').fillColor(TEAL).text(value || '-');
      };

      const doj = emp.dateOfJoining ? new Date(emp.dateOfJoining).toLocaleDateString('en-GB') : '-';
      const aadhaar = emp.aadhaarNumber ? (String(emp.aadhaarNumber).slice(0, 4) + '**** ****') : '-';
      const leftCol = [
        ['Employee ID:', payslip.employeeCode],
        ['Designation:', payslip.designation],
        ['Date of Joining:', doj],
        ['Aadhaar No:', aadhaar],
        ['UAN:', emp.pfNumber || '-']
      ];
      const midCol = [
        ['Employee Name:', payslip.employeeName],
        ['Department:', emp.department || '-'],
        ['Location:', settings.companyName || '-'],
        ['PAN No:', emp.panNumber || '-'],
        ['ESI No:', '-']
      ];
      const rightCol = [
        ['Net Pay:', num(payslip.netPay)],
        ['Payable Days:', String(payslip.paidDays)]
      ];

      const lh = 17;
      for (let i = 0; i < 5; i++) {
        kv(0, leftCol[i][0], leftCol[i][1], y);
        kv(1, midCol[i][0], midCol[i][1], y);
        if (rightCol[i]) kv(2, rightCol[i][0], rightCol[i][1], y);
        y += lh;
      }
      y += 6;

      gradientBand(y, 6);
      y += 6 + 16;

      // ---------- EARNINGS / DEDUCTIONS TABLE ----------
      const w = [contentW * 0.36, contentW * 0.14, contentW * 0.36, contentW * 0.14];
      const cx = [margin, margin + w[0], margin + w[0] + w[1], margin + w[0] + w[1] + w[2]];
      const rowH = 19;

      const cell = (ci, yy, text, opts = {}) => {
        if (opts.fill) doc.rect(cx[ci], yy, w[ci], rowH).fill(opts.fill);
        doc.rect(cx[ci], yy, w[ci], rowH).strokeColor(LINE).lineWidth(0.5).stroke();
        doc.font(opts.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(8.5).fillColor(opts.color || DARK)
          .text(text == null ? '' : String(text), cx[ci] + 6, yy + 5.5, { width: w[ci] - 12, align: opts.align || 'left' });
      };

      let ty = y;
      cell(0, ty, 'Earnings', { bold: true, fill: GREENHDR, color: NAVY, align: 'center' });
      cell(1, ty, 'Amount', { bold: true, fill: GREENHDR, color: NAVY, align: 'center' });
      cell(2, ty, 'Deductions', { bold: true, fill: GREENHDR, color: NAVY, align: 'center' });
      cell(3, ty, 'Amount', { bold: true, fill: GREENHDR, color: NAVY, align: 'center' });
      ty += rowH;

      const earnRows = [
        ['Basic Earning', e.basic],
        ['House Rent Allowance', e.hra],
        ['Special Allowance', e.specialAllowance]
      ];
      if (e.allowances) earnRows.push(['Allowances', e.allowances]);
      if (e.overtime) earnRows.push(['Overtime', e.overtime]);
      if (e.bonus) earnRows.push(['Bonus', e.bonus]);
      if (e.designCharge) earnRows.push(['Design Charge', e.designCharge]);

      const dedRows = [
        ['Income Tax', 0],
        ['Professional Tax', d.professionalTax || 0],
        ['Provident Fund (PF)', d.pf || 0],
        ['Employee State Insurance (ESI)', d.esi || 0]
      ];
      if (d.lop) dedRows.push(['Loss of Pay', d.lop]);
      if (d.loan) dedRows.push(['Loan', d.loan]);
      if (d.other) dedRows.push(['Other', d.other]);

      const rc = Math.max(earnRows.length, dedRows.length);
      for (let i = 0; i < rc; i++) {
        const er = earnRows[i];
        const dr = dedRows[i];
        cell(0, ty, er ? er[0] : '', { color: TEAL });
        cell(1, ty, er ? num(er[1]) : '', { color: DARK });
        cell(2, ty, dr ? dr[0] : '', { color: TEAL });
        cell(3, ty, dr ? num(dr[1]) : '', { color: DARK });
        ty += rowH;
      }
      // Gross totals row
      cell(0, ty, 'Gross Earnings', { bold: true, color: NAVY });
      cell(1, ty, num(payslip.grossEarnings), { bold: true, color: DARK });
      cell(2, ty, 'Gross Deductions', { bold: true, color: NAVY });
      cell(3, ty, num(payslip.totalDeductions), { bold: true, color: DARK });
      ty += rowH;
      y = ty + 20;

      // ---------- BANK DETAILS ----------
      const bankLine = (label, value) => {
        doc.fontSize(9).font('Helvetica-Bold').fillColor(NAVY).text(label + ' ', margin, y, { continued: true });
        doc.font('Helvetica').fillColor(TEAL).text(value || '-');
        y = doc.y + 4;
      };
      bankLine('Bank Name:', bd.bankName);
      bankLine('A/C Number:', bd.accountNumber);
      bankLine('IFSC Code:', bd.ifscCode);

      // ---------- FOOTER ----------
      y += 8;
      doc.moveTo(margin, y).lineTo(right, y).strokeColor(LINE).lineWidth(0.7).stroke();
      y += 16;
      doc.fontSize(8.5).font('Helvetica-Bold').fillColor(NAVY).text('Tax Regime: ', margin, y, { continued: true });
      doc.font('Helvetica').fillColor(TEAL).text('Old Regime');
      y = doc.y + 10;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(RED).text('** Note: ', margin, y, { continued: true });
      doc.font('Helvetica').fillColor(RED).text('This is a System generated Payslip, hence does not require any Signature');
      y = doc.y + 6;
      doc.fontSize(8).font('Helvetica-Bold').fillColor(NAVY).text(`** All Figures mentioned are in ${currency}`, margin, y);

      doc.end();
    } catch (err) {
      reject(err);
    }
  });
}

module.exports = router;
