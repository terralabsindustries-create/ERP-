'use strict';

/**
 * What a customer still owes for a job, from the authoritative records, for
 * cash-on-delivery and the "deliver unpaid?" control.
 *
 *  - Issued (non-draft, non-cancelled) invoices of the job: their balanceAmount
 *    already reflects payments, credit and debit notes.
 *  - Otherwise (not invoiced yet): the sales order / job value less advances
 *    taken for that order and not applied to an invoice.
 */
const mongoose = require('mongoose');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Job = require('../models/Job');
const { unallocatedOf } = require('./paymentLedger');

const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

async function outstandingForJob(jobId, scope = {}) {
  const job = await Job.findOne({ _id: jobId, ...scope }).select('orderTotals estimatedCost isSalesOrder customerId approval').lean();
  if (!job) return null;
  const invoices = await Invoice.find({ jobId: job._id, status: { $nin: ['draft', 'cancelled', 'refunded'] } }).select('invoiceNumber totalAmount balanceAmount').lean();
  if (invoices.length) {
    const total = round2(invoices.reduce((s, i) => s + (i.totalAmount || 0), 0));
    const outstanding = round2(invoices.reduce((s, i) => s + Math.max(0, i.balanceAmount || 0), 0));
    return {
      invoiced: true, total, paid: round2(total - outstanding), outstanding,
      customerId: String(job.customerId), salesOrderId: job.isSalesOrder ? String(job._id) : null,
      invoices: invoices.filter((i) => (i.balanceAmount || 0) > 0).map((i) => ({ _id: String(i._id), invoiceNumber: i.invoiceNumber, balance: round2(i.balanceAmount) }))
    };
  }
  const total = round2(job.orderTotals?.total ?? job.estimatedCost ?? 0);
  const advances = await Payment.find({ salesOrderId: job._id, status: 'completed' }).select('amount status allocations').lean();
  const paid = round2(Math.min(total, advances.reduce((s, p) => s + unallocatedOf(p), 0)));
  return { invoiced: false, total, paid, outstanding: round2(Math.max(0, total - paid)), customerId: String(job.customerId), salesOrderId: job.isSalesOrder ? String(job._id) : null, invoices: [] };
}

module.exports = { outstandingForJob, mongoose };
