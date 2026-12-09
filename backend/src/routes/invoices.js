const express = require('express');
const mongoose = require('mongoose');
const { body, query } = require('express-validator');
const { validate } = require('../middleware/validate');
const Invoice = require('../models/Invoice');
const Payment = require('../models/Payment');
const Customer = require('../models/Customer');
const Job = require('../models/Job');
const Delivery = require('../models/Delivery');
const WalkInJob = require('../models/WalkInJob');
const HsnCode = require('../models/HsnCode');
const Settings = require('../models/Settings');
const { settingsOwnerId, businessSettings } = require('../utils/businessSettings');
const ActivityLog = require('../models/ActivityLog');
const PDFService = require('../services/PDFService');
const InventoryService = require('../services/InventoryService');
const { createInvoiceWithStock } = require('../services/invoiceCreation');
const { issueInvoice, IssueError } = require('../services/invoiceIssue');
const ledger = require('../services/paymentLedger');
const { releaseQuotationForInvoice } = require('../services/quotationLink');
const { protect } = require('../middleware/auth');
const { requirePermission, userCan } = require('../middleware/requirePermission');
const { parseDesignCharge, parseGstRate, priceInvoiceDocument, HSN_PATTERN } = require('../utils/billing');

// Bills marked "No GST" stay visible only to logins granted
// "Invoicing (View No GST)".
// Shared with the dashboard (utils/invoiceViews.js), so its figures match this list.
const invoiceViews = require('../utils/invoiceViews');
const { noGstVisibility } = invoiceViews;
const { staffScopeQuery } = require('../utils/dataScopeHelper');
const { orgScope, orgMemberIds } = require('../utils/accessScope');
const { jobScope } = require('../utils/jobAccess');
const approvalRules = require('../utils/invoiceApproval');
const { invoiceReadScope } = require('../utils/invoiceScope');
const { shareUrl } = require('../utils/invoiceShare');
const { billingHoldProblem } = require('../utils/jobBillingHold');
const { sendWhatsAppMessage, buildTemplateVariables } = require('../utils/metaWhatsApp');

const { idempotent } = require('../middleware/idempotency');

const { resolveLinePrices, PricingError } = require('../services/pricingService');

const router = express.Router();

// Sending a draft to the customer issues it first, so the document they
// receive carries its official invoice number (never a DRAFT identifier).
// Returns the issued invoice re-read with the same population, or the
// invoice unchanged when it was already issued.
async function issueBeforeSending(invoice, populate) {
  if (invoice.status !== 'draft') return { invoice, issued: false };
  const issued = await issueInvoice({ _id: invoice._id });
  let query = Invoice.findById(issued._id);
  for (const p of populate) query = query.populate(...p);
  return { invoice: await query, issued: true };
}

/**
 * An invoice row as the list returns it, with what is really still due.
 * `balanceAmount` is a stored copy that older records can have wrong (missing,
 * or 0 on a bill nothing was paid on); the money owed is always the amount
 * receivable (total adjusted by credit/debit notes) less what is paid, so that
 * is what `outstandingAmount` and the returned `balanceAmount` say.
 */
function withOutstanding(row) {
  if (['draft', 'cancelled', 'refunded'].includes(row.status)) return row;
  const receivable = Invoice.receivableOf(row);
  const paid = Math.max(0, Number(row.paidAmount || 0));
  const outstanding = Math.round((Math.max(0, receivable - paid) + Number.EPSILON) * 100) / 100;
  return {
    ...row,
    receivableAmount: receivable,
    outstandingAmount: outstanding,
    balanceAmount: outstanding
  };
}

const SEND_POPULATE = [['customerId', 'name email phone address gstNumber'], ['jobId', 'title']];

// Kept for the response shape: true once the invoice is issued.
async function markIssuedAfterDelivery(invoice) {
  return invoice.status !== 'draft';
}

/*
  Fields that make up an issued invoice's tax document. Once issued they are
  locked: an error is corrected with a credit note or debit note
  (/api/credit-notes) or by cancelling the invoice, which keeps its number.
  Notes, terms, payment terms, the due date and the job link stay editable.
*/
const LOCKED_WHEN_ISSUED = ['items', 'designCharge', 'designChargeGstRate', 'discountAmount', 'isInterState', 'customerId', 'invoiceDate', 'noGst', 'placeOfSupply', 'reverseCharge'];
const ISSUED_LOCKED = (invoice, fields) => ({
  status: 'error',
  code: 'INVOICE_ISSUED_LOCKED',
  message: `Invoice ${invoice.invoiceNumber} has been issued, so its amounts, customer and date can no longer be edited. Raise a credit note or debit note to correct it, or cancel it.`,
  details: { fields }
});

const INVOICE_CHANGED = {
  status: 'error',
  message: 'This invoice changed while you were working on it (a payment may have been recorded). Reload it and try again.',
  code: 'INVOICE_CHANGED'
};

/**
 * Refuses to delete or cancel an invoice that payments are applied to: the
 * money would be counted as received against an invoice that no longer
 * counts. Taking the payments off it first (Payments → Allocate) puts that
 * money back on the customer's account.
 */
async function paymentsBlock(invoice, action) {
  const rows = await ledger.paymentsForInvoice(invoice._id);
  const live = rows.filter(({ payment }) => ['completed', 'pending'].includes(payment.status));
  if (!live.length) return null;
  const applied = ledger.round2(live.reduce((sum, r) => sum + r.appliedAmount, 0));
  return {
    status: 'error',
    message: `${live.length === 1 ? 'A payment' : `${live.length} payments`} (₹${applied.toLocaleString('en-IN')}) ${live.length === 1 ? 'is' : 'are'} applied to ${invoice.invoiceNumber}. Take ${live.length === 1 ? 'it' : 'them'} off the invoice in Payments before you ${action} it; the money then stays on the customer's account.`,
    code: 'INVOICE_HAS_PAYMENTS',
    details: { payments: live.map(({ payment, appliedAmount }) => ({ _id: payment._id, paymentId: payment.paymentId, appliedAmount })) }
  };
}

// India's calendar day, whatever the server's clock (utils/invoiceViews.js).
const startOfToday = () => invoiceViews.istStartOfToday();

// The views of the invoice list. "Unpaid" and "overdue" (utils/invoiceViews.js)
// count only bills that are owed: not a draft, cancelled or refunded bill.
const ISSUED = { status: { $nin: ['draft', 'cancelled'] } };
// Paid means marked paid with nothing left due (see utils/invoiceViews.js).
const SETTLED = { paymentStatus: 'paid', balanceAmount: { $lte: 0.005 } };
const INVOICE_VIEWS = {
  draft: () => ({ status: 'draft' }),
  // Same rule as the dashboard: a refunded bill is not owed either.
  unpaid: () => invoiceViews.owed(),
  overdue: () => invoiceViews.overdue(),
  paid: () => ({ ...ISSUED, ...SETTLED }),
  cancelled: () => ({ status: 'cancelled' }),
  // Printing-team review (routes/invoiceApprovals.js). Bills without a review record count as approved.
  pending_approval: () => ({ 'approval.status': 'pending', status: { $ne: 'cancelled' } }),
  rejected: () => ({ 'approval.status': 'rejected', status: { $ne: 'cancelled' } })
};

// A delivery record belongs to a job, not an invoice line. Keep the unpaid
// list honest about that distinction, including invoices with no linked job.
function deliveryState(job, records = [], counterJob, invoice) {
  if (job?.status === 'delivered') return { status: 'delivered', evidence: 'Job ticket marked delivered', source: 'job' };
  const active = records.filter((d) => d.status !== 'cancelled');
  const delivered = active.filter((d) => d.status === 'delivered').length;
  if (active.length && delivered === active.length) return { status: 'delivered', evidence: 'All recorded deliveries marked delivered', source: 'job' };
  if (delivered) return { status: 'part_delivered', evidence: `${delivered} of ${active.length} recorded deliveries marked delivered`, source: 'job' };
  if (active.some((d) => d.status === 'in_transit')) return { status: 'in_transit', evidence: 'Delivery is in transit', source: 'job' };
  if (active.some((d) => d.status === 'scheduled')) return { status: 'scheduled', evidence: 'Delivery is scheduled', source: 'job' };
  if (active.some((d) => d.status === 'failed')) return { status: 'failed', evidence: 'Delivery attempt failed', source: 'job' };
  if (job?.status === 'completed') return { status: 'ready', evidence: 'Job completed; delivery not recorded', source: 'job' };
  if (job) return { status: 'not_delivered', evidence: 'No delivery recorded for this job', source: 'job' };
  if (counterJob?.status === 'collected') return { status: 'collected', evidence: 'Counter job collected by customer', source: 'counter' };
  if (counterJob?.status === 'ready') return { status: 'ready', evidence: 'Counter job ready for pickup', source: 'counter' };
  if (counterJob) return { status: 'not_delivered', evidence: 'Counter job not yet collected', source: 'counter' };
  if (invoice?.fulfillmentStatus === 'delivered') {
    return { status: 'delivered', evidence: `Manually marked delivered${invoice.fulfilledByName ? ` by ${invoice.fulfilledByName}` : ''}`, source: 'invoice' };
  }
  if (invoice?.fulfillmentStatus === 'not_delivered') return { status: 'not_delivered', evidence: 'Manually marked not delivered', source: 'invoice' };
  return { status: 'untracked', evidence: 'No linked job or delivery confirmation', source: 'invoice' };
}

// Helper function to get company info from settings with validation
async function getCompanyInfo(user) {
  const settings = await businessSettings(user);
  
  // Check if company name is configured
  if (!settings.companyName || settings.companyName === 'My Company') {
    return {
      isConfigured: false,
      error: 'Company details not configured. Please go to Settings > Company to add your company information before generating invoices.'
    };
  }
  
  // Format address
  const addressParts = [];
  if (settings.companyAddress) {
    if (settings.companyAddress.street) addressParts.push(settings.companyAddress.street);
    if (settings.companyAddress.city) addressParts.push(settings.companyAddress.city);
    if (settings.companyAddress.state) addressParts.push(settings.companyAddress.state);
    if (settings.companyAddress.zipCode) addressParts.push(settings.companyAddress.zipCode);
  }
  
  const formattedAddress = addressParts.length > 0 ? addressParts.join(', ') : '';

  // Multi-line address block for invoice/quotation header (SynX style)
  const addr = settings.companyAddress || {};
  const addressLines = [];
  if (addr.street) addressLines.push(addr.street);
  if (addr.city) addressLines.push(addr.city + (addr.zipCode ? ' - ' + addr.zipCode : ''));
  else if (addr.zipCode) addressLines.push(addr.zipCode);
  const stateCountry = [addr.state, addr.country].filter(Boolean).join(', ').toUpperCase();
  if (stateCountry) addressLines.push(stateCountry);

  return {
    isConfigured: true,
    name: settings.companyName,
    address: formattedAddress,
    addressLines,
    logo: settings.companyLogo || '',
    currency: settings.currency || 'INR',
    phone: settings.companyPhone || '',
    email: settings.companyEmail || '',
    gstNumber: settings.gstNumber || '',
    panNumber: settings.panNumber || '',
    stateName: settings.companyAddress?.state || '',
    country: settings.companyAddress?.country || '',
    paymentQRCode: settings.paymentQRCode || '',
    // Bank details
    bankName: settings.bankName || '',
    accountNumber: settings.accountNumber || '',
    accountName: settings.companyName || '',
    ifscCode: settings.ifscCode || '',
    branchName: settings.branchName || '',
    upiId: settings.upiId || ''
  };
}

// Validation rules. The line rules apply to create, and to an edit that sends lines.
const INVOICE_UNITS = Invoice.schema.path('items').schema.path('unit').enumValues;
// GST rates in force or still found on bills: the slabs (0, 5, 12, 18, 28, 40
// after the 2025 revision keeps 0/5/18/40) and the special rates (0.1, 0.25, 1,
// 1.5, 3, 6, 7.5). Anything else is a typing slip, not a GST rate.
const GST_RATES = [0, 0.1, 0.25, 1, 1.5, 3, 5, 6, 7.5, 12, 18, 28, 40];
const isGstSlab = (v) => {
  if (v === null || v === undefined) return true;
  const n = parseGstRate(v);
  return n !== null && GST_RATES.some((r) => Math.abs(r - n) < 1e-9);
};
const GST_RATE_MESSAGE = `GST rate must be one of ${GST_RATES.join(', ')}%`;
const lineValidation = [
  body('items.*.itemName').trim().notEmpty().withMessage('Item name is required'),
  body('items.*.quantity').isFloat({ min: 0.01 }).withMessage('Quantity must be greater than 0'),
  body('items.*.unitPrice').isFloat({ gt: 0 }).withMessage('Every line needs a rate above 0'),
  body('items.*.hsnCode').optional({ values: 'falsy' }).trim().matches(HSN_PATTERN).withMessage('HSN codes are 4 to 8 digits'),
  body('items.*.unit').optional({ values: 'falsy' }).isIn(INVOICE_UNITS).withMessage('Invalid unit'),
  body('items.*.length').optional({ values: 'falsy' }).isFloat({ min: 0 }).withMessage('Length cannot be negative'),
  body('items.*.width').optional({ values: 'falsy' }).isFloat({ min: 0 }).withMessage('Width cannot be negative'),
  body('items.*.gstRate').optional({ values: 'null' }).custom((v) => v !== '' && parseGstRate(v) !== null).withMessage('Enter a GST rate from 0 to 100% (0 if the item carries no GST); a blank rate is not treated as 0'),
  body('designCharge').optional({ values: 'falsy' }).custom((v) => parseDesignCharge(v) !== null).withMessage('Design charge must be an amount of 0 or more'),
  body('designCharge.gstRate').optional({ values: 'null' }).custom((v) => parseGstRate(v) !== null).withMessage('The design charge GST rate must be from 0 to 100%'),
  body('designChargeGstRate').optional({ values: 'null' }).custom((v) => parseGstRate(v) !== null).withMessage('The design charge GST rate must be from 0 to 100%'),
  body('items.*.gstRate').optional({ values: 'null' }).custom(isGstSlab).withMessage(GST_RATE_MESSAGE),
  body('designChargeGstRate').optional({ values: 'null' }).custom(isGstSlab).withMessage(`Design charge: ${GST_RATE_MESSAGE}`),
  body('designCharge.gstRate').optional({ values: 'null' }).custom(isGstSlab).withMessage(`Design charge: ${GST_RATE_MESSAGE}`),
  body('designChargeSacCode').optional({ values: 'falsy' }).trim().matches(/^\d{6}$/).withMessage('SAC is 6 digits'),
  body('placeOfSupply').optional({ values: 'falsy' }).custom((v) => !!require('../utils/gstStates').stateCodeOf(v)).withMessage('Place of supply must be a GST state code or state name'),
  body('discountAmount').optional({ values: 'falsy' }).isFloat({ min: 0 }).withMessage('Discount cannot be negative'),
  body('isInterState').optional({ values: 'null' }).isBoolean().withMessage('isInterState must be true or false')
];
const invoiceValidation = [
  body('customerId').notEmpty().withMessage('Customer ID is required'),
  // Without a due date the invoice is due 30 days after its date (set in the handler).
  body('dueDate').optional({ values: 'falsy' }).isISO8601().withMessage('Due date must be a valid date'),
  body('status').optional({ values: 'falsy' }).isIn(['draft', 'sent']).withMessage('A new invoice is a draft or sent'),
  body('items').isArray().withMessage('Items must be an array'),
  ...lineValidation
];

/** A reference as the client may send it: an id, or the populated object. */
const idOf = (value) => (value && typeof value === 'object' ? value._id || value.id : value);

/**
 * The job ticket to link to an invoice for `customerId`, as { job }, or why it
 * cannot be linked, as { problem }: it must be one of the business's job
 * tickets, raised for that customer. A job of another business reads as not
 * found, exactly like one that does not exist, so ids of other businesses
 * reveal nothing.
 */
async function linkableJob(user, jobId, customerId) {
  const job = mongoose.isValidObjectId(jobId)
    ? await Job.findOne({ _id: jobId, ...orgScope(user) }).select('customerId title')
    : null;
  if (!job) return { problem: { status: 404, message: 'Job ticket not found' } };
  if (String(job.customerId) !== String(customerId)) {
    return { problem: { status: 400, message: 'This job ticket is for a different customer. Choose the job ticket\'s customer, or another job ticket.' } };
  }
  return { job };
}

/** `text` for use inside a regex, matched literally. */
const escapeRegex = (text) => String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Lines (with their GST rates), design charge and discount → the stored lines,
 * the design charge's tax and the totals the Invoice pre-save hook will arrive
 * at. See utils/billing.js priceInvoiceDocument.
 */
const priceInvoice = (input) => priceInvoiceDocument(input);

// A skipped invoice leaves a job ticket, not an invoice document. List those
// jobs on the Invoices page so they can be billed later without inventing an
// empty draft invoice. Any non-cancelled invoice in this business counts, even
// if another staff member created it or this login cannot view No GST bills.
router.get('/pending-jobs', protect, requirePermission('Invoicing: Create & Edit'), async (req, res) => {
  try {
    const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.query.limit, 10) || 25));
    const invoicedJobIds = await Invoice.distinct('jobId', {
      ...orgScope(req.user),
      jobId: { $ne: null },
      status: { $ne: 'cancelled' }
    });
    // Only job tickets this login may see (utils/jobAccess.js).
    const filter = {
      ...jobScope(req.user),
      _id: { $nin: invoicedJobIds },
      status: { $ne: 'cancelled' },
      // A job marked "Not billed – do not invoice" is not waiting to be billed.
      'billingHold.active': { $ne: true }
    };
    const search = String(req.query.search || '').trim();
    if (search) filter.title = { $regex: escapeRegex(search), $options: 'i' };

    const [jobs, totalJobs] = await Promise.all([
      Job.find(filter)
        .select('title status customerId items designCharge dueDate estimatedCost createdAt')
        .populate('customerId', 'name')
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      Job.countDocuments(filter)
    ]);
    res.json({ status: 'success', data: { jobs, pagination: { current: page, totalJobs } } });
  } catch (error) {
    console.error('Get jobs awaiting invoice error:', error);
    res.status(500).json({ status: 'error', message: 'Could not load jobs awaiting invoice' });
  }
});

// @route   GET /api/invoices
// @desc    Get all invoices for the authenticated user
// @access  Private
router.get('/', protect, [
  query('status').optional({ values: 'falsy' }).isIn(['all', 'draft', 'sent', 'paid', 'overdue', 'cancelled', 'refunded']),
  query('paymentStatus').optional({ values: 'falsy' }).custom(value => {
    const statuses = value.split(',');
    const valid = ['pending', 'partial', 'paid', 'overdue'];
    return statuses.every(s => valid.includes(s));
  }),
  query('search').optional({ values: 'falsy' }).trim(),
  query('jobId').optional({ values: 'falsy' }).isMongoId().withMessage('jobId must be a valid id'),
  query('customerId').optional({ values: 'falsy' }).isMongoId().withMessage('customerId must be a valid id'),
  query('page').optional({ values: 'falsy' }).isInt({ min: 1 }),
  query('limit').optional({ values: 'falsy' }).isInt({ min: 1, max: 100 }),
  query('view').optional({ values: 'falsy' }).isIn(Object.keys(INVOICE_VIEWS))
], async (req, res) => {
  try {
    const {
      status,
      paymentStatus,
      search,
      jobId,
      page = 1,
      limit = 10,
      sortBy = 'invoiceDate',
      sortOrder = 'desc'
    } = req.query;

    // Build query - staff see only the invoices they created; the admin and
    // view-all logins see every invoice in the dataScope
    const queryConditions = [await invoiceReadScope(req.user), noGstVisibility(req.user)];

    // Used to find a job's invoices, e.g. when opening one for editing from
    // the job list.
    // Nothing in this file calls validationResult(), so the id is checked here
    // rather than letting a bad one fail the query as a cast error.
    if (jobId && /^[0-9a-fA-F]{24}$/.test(jobId)) {
      queryConditions.push({ jobId });
    }

    // Used by Record Payment to list one customer's unpaid invoices.
    if (req.query.customerId && /^[0-9a-fA-F]{24}$/.test(req.query.customerId)) {
      queryConditions.push({ customerId: req.query.customerId });
    }

    if (status && status !== 'all') {
      queryConditions.push({ status: status });
    }

    if (req.query.view && INVOICE_VIEWS[req.query.view]) {
      queryConditions.push(INVOICE_VIEWS[req.query.view]());
    }

    if (paymentStatus && paymentStatus !== 'all') {
      const statuses = paymentStatus.split(',');
      if (statuses.length > 1) {
        queryConditions.push({ paymentStatus: { $in: statuses } });
      } else {
        queryConditions.push({ paymentStatus: paymentStatus });
      }
    }

    // Build final query
    let query = {};
    if (queryConditions.length === 1) {
      query = queryConditions[0];
    } else if (queryConditions.length > 1) {
      query = { $and: queryConditions };
    }

    // Add search filter with proper $and combination. The text is matched
    // literally, so "(" or "C++" finds what was typed instead of failing. A
    // job is found by the title stored on the invoice, and by the current
    // title of the job ticket it links to (older invoices did not store one).
    if (search) {
      const rx = { $regex: escapeRegex(search), $options: 'i' };
      const jobIds = await Job.find({ ...orgScope(req.user), title: rx }).select('_id').limit(500).lean();
      const searchCondition = {
        $or: [
          { invoiceNumber: rx },
          { customerName: rx },
          { jobTitle: rx },
          ...(jobIds.length ? [{ jobId: { $in: jobIds.map((j) => j._id) } }] : [])
        ]
      };

      if (Object.keys(query).length > 0) {
        // Combine existing query with search using $and
        query = { $and: [query, searchCondition] };
      } else {
        query = searchCondition;
      }
    }
    
    // Calculate pagination
    const skip = (page - 1) * limit;
    
    // Build sort object
    // Newest first. Ties (several invoices on one date) fall back to when they
    // were created, then to the id, so the latest invoice is always on top and
    // paging never repeats or skips a row.
    const sort = {};
    sort[sortBy] = sortOrder === 'desc' ? -1 : 1;
    if (sortBy !== 'createdAt') sort.createdAt = sortOrder === 'desc' ? -1 : 1;
    sort._id = sortOrder === 'desc' ? -1 : 1;
    
    // Execute query
    const invoices = await Invoice.find(query)
      .populate('customerId', 'name email phone gstNumber')
      .populate('jobId', 'title status')
      .sort(sort)
      .skip(skip)
      .limit(parseInt(limit));

    let invoiceRows = invoices.map((invoice) => withOutstanding(invoice.toObject()));
    if (req.query.view === 'unpaid' && invoices.length) {
      const jobIds = invoices.map((i) => i.jobId?._id).filter(Boolean);
      const invoiceIds = invoices.map((i) => i._id);
      const members = jobIds.length && req.user.dataScope ? await orgMemberIds(req.user) : [];
      const deliveryScope = req.user.dataScope
        ? { $or: [{ dataScope: req.user.dataScope }, { userId: { $in: members } }] }
        : { userId: req.user._id };
      const [deliveries, counterJobs] = await Promise.all([
        jobIds.length ? Delivery.find({ ...deliveryScope, jobId: { $in: jobIds } }).select('jobId status').lean() : [],
        WalkInJob.find({ ...orgScope(req.user), 'billing.invoice': { $in: invoiceIds } }).select('billing.invoice status').lean()
      ]);
      const byJob = new Map();
      for (const delivery of deliveries) {
        const key = String(delivery.jobId);
        if (!byJob.has(key)) byJob.set(key, []);
        byJob.get(key).push(delivery);
      }
      const byInvoice = new Map(counterJobs.map((job) => [String(job.billing.invoice), job]));
      invoiceRows = invoices.map((invoice) => {
        const job = invoice.jobId;
        const state = deliveryState(job, byJob.get(String(job?._id)) || [], byInvoice.get(String(invoice._id)), invoice);
        return { ...withOutstanding(invoice.toObject()), deliveryStatus: state.status, deliveryEvidence: state.evidence, deliverySource: state.source };
      });
    }
    
    // Get total count
    const totalInvoices = await Invoice.countDocuments(query);
    
    res.status(200).json({
      status: 'success',
      data: {
        invoices: invoiceRows,
        pagination: {
          current: parseInt(page),
          total: Math.ceil(totalInvoices / limit),
          count: invoices.length,
          totalInvoices
        }
      }
    });
    
  } catch (error) {
    console.error('Get invoices error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while fetching invoices'
    });
  }
});

// A standalone invoice has no job delivery record. Staff with delivery status
// permission can record its handover without changing any tax or payment data.
router.patch('/:id/fulfillment', protect, requirePermission('Delivery: Update Status'), [
  body('status').isIn(['delivered', 'not_delivered']).withMessage('Choose Delivered or Not delivered')
], validate, async (req, res) => {
  try {
    const invoice = mongoose.isValidObjectId(req.params.id)
      ? await Invoice.findOne({ _id: req.params.id, ...staffScopeQuery(req.user), ...noGstVisibility(req.user) })
      : null;
    if (!invoice) return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    if (['draft', 'cancelled'].includes(invoice.status)) {
      return res.status(409).json({ status: 'error', message: 'Only issued invoices can have a delivery confirmation' });
    }
    const [linkedJob, counterJob] = await Promise.all([
      invoice.jobId ? Job.exists({ _id: invoice.jobId, ...orgScope(req.user) }) : null,
      WalkInJob.exists({ ...orgScope(req.user), 'billing.invoice': invoice._id })
    ]);
    if (linkedJob || counterJob) {
      return res.status(409).json({ status: 'error', message: 'Update delivery on the linked job instead' });
    }

    const delivered = req.body.status === 'delivered';
    await Invoice.updateOne({ _id: invoice._id, ...staffScopeQuery(req.user) }, {
      $set: {
        fulfillmentStatus: req.body.status,
        fulfilledBy: req.user._id,
        fulfilledByName: req.user.fullName,
        ...(delivered ? { fulfilledAt: new Date() } : {})
      },
      ...(!delivered ? { $unset: { fulfilledAt: 1 } } : {})
    });
    ActivityLog.logActivity({
      action: 'Invoice Delivery Status Updated',
      description: `${invoice.invoiceNumber} marked ${delivered ? 'delivered' : 'not delivered'}`,
      entityType: 'invoice', entityId: invoice._id, entityName: invoice.invoiceNumber,
      performedBy: req.user._id, performedByName: req.user.fullName,
      actionType: 'update', changes: { fulfillmentStatus: req.body.status },
      severity: 'medium', userId: req.user._id, dataScope: req.user.dataScope
    }).catch((error) => console.error('Invoice delivery audit log failed:', error.message));
    return res.status(200).json({ status: 'success', data: { fulfillmentStatus: req.body.status } });
  } catch (error) {
    console.error('Invoice delivery status update failed:', error);
    return res.status(500).json({ status: 'error', message: 'Could not update delivery status' });
  }
});

// @route   GET /api/invoices/:id
// @desc    Get single invoice
// @access  Private
router.get('/:id', protect, async (req, res) => {
  try {
    const findQuery = { $and: [{ _id: req.params.id }, await invoiceReadScope(req.user), noGstVisibility(req.user)] };

    const invoice = await Invoice.findOne(findQuery)
      .populate('customerId', 'name email phone gstNumber address')
      .populate('jobId', 'title status description');
    
    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }

    // Every payment applied to this invoice, with the part of it applied here
    // (a payment can be split across invoices).
    const rows = await ledger.paymentsForInvoice(invoice._id);
    const paymentHistory = rows.map(({ payment, appliedAmount }) => ({
      _id: payment._id,
      paymentId: payment.paymentId,
      paymentDate: payment.paymentDate,
      paymentMethod: payment.paymentMethod,
      referenceNumber: payment.referenceNumber,
      status: payment.status,
      amount: payment.amount,
      appliedAmount
    }));
    const recordedAmount = ledger.round2(rows.filter(({ payment }) => payment.status === 'completed').reduce((sum, r) => sum + r.appliedAmount, 0));

    res.status(200).json({
      status: 'success',
      data: {
        invoice,
        paymentHistory,
        // paidAmount = recordedAmount (payments) + manualPaidAmount (recorded on the invoice itself).
        paymentSummary: { recordedAmount, manualPaidAmount: ledger.manualPaidOf(invoice, recordedAmount) }
      }
    });
    
  } catch (error) {
    console.error('Get invoice error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while fetching invoice'
    });
  }
});

// @route   POST /api/invoices
// @desc    Create new invoice
// @access  Private
router.post('/', protect, requirePermission('Invoicing: Create & Edit'), idempotent, invoiceValidation, validate, async (req, res) => {
  try {
    // The due date is worked out below from the invoice date and payment
    // terms; one typed by the user is kept and recorded as an override.
    const requestedDueDate = req.body.dueDate || undefined;
    delete req.body.dueDate;

    // Every money figure is recomputed here from quantity, dimensions, unit
    // price and each line's GST rate. The client sends its own totals for
    // display, but they are never trusted. Line prices are before tax — a job
    // ticket's GST-inclusive item totals are never taken, so GST is added once.
    // IGST or CGST+SGST is worked out from the place of supply against the
    // business's state (utils/gstPlace.js); a choice sent with the request is
    // honoured but flagged when it contradicts the rules.
    let gstPlace;
    {
      const { determinePlace } = require('../utils/gstPlace');
      const custId = idOf(req.body.customerId);
      const cust = !mongoose.isValidObjectId(custId) ? null : await Customer.findOne({ _id: custId, ...(req.user.dataScope ? { dataScope: req.user.dataScope } : { userId: req.user._id }) }).select('gstNumber state').lean();
      const settings = await businessSettings(req.user);
      gstPlace = determinePlace({
        supplierState: settings.gstNumber || settings.companyAddress?.state, customer: cust || {},
        explicitPlace: req.body.placeOfSupply, explicitInterState: typeof req.body.isInterState === 'boolean' ? req.body.isInterState : undefined
      });
    }
    const isInterState = gstPlace.isInterState;
    let pricedItems;
    try {
      pricedItems = await resolveLinePrices(req.body.items, { user: req.user, customerId: req.body.customerId, canOverride: userCan(req.user, 'Pricing Master: Override Price') });
    } catch (e) {
      if (e instanceof PricingError) return res.status(e.status).json({ status: 'error', code: e.code, message: e.message });
      throw e;
    }
    const priced = priceInvoice({
      items: pricedItems,
      designCharge: req.body.designCharge,
      designChargeGstRate: req.body.designChargeGstRate,
      discount: req.body.discountAmount,
      isInterState
    });
    if (priced.error) {
      return res.status(400).json({ status: 'error', message: priced.error });
    }
    const { lines, totals, design } = priced;
    if (lines.length === 0 && design.designCharge <= 0) {
      return res.status(400).json({ status: 'error', message: 'Add an item or a design charge above 0' });
    }

    // Check stock for the priced lines (an area line needs its total area). A draft takes no stock,
    // so it is not checked; issuing it takes the stock and refuses if there is not enough by then.
    const stockCheck = (req.body.status || 'draft') === 'draft' ? { available: true } : await InventoryService.checkStockAvailability(lines, req.user);
    if (!stockCheck.available) {
      return res.status(400).json({
        status: 'error',
        message: 'Insufficient stock for invoice items',
        details: stockCheck.errors,
        stockCheck: stockCheck.items
      });
    }

    // Build customer query with dataScope or userId
    const customerId = idOf(req.body.customerId);
    const customerQuery = req.user.dataScope
      ? { _id: customerId, dataScope: req.user.dataScope }
      : { _id: customerId, userId: req.user._id };

    const customer = await Customer.findOne(customerQuery);
    if (!customer) {
      return res.status(404).json({
        status: 'error',
        message: 'Customer not found'
      });
    }

    // A linked job ticket must be this business's, for this customer. The
    // client sends "" (or nothing) for no job.
    const jobId = idOf(req.body.jobId);
    let job = null;
    if (jobId) {
      const link = await linkableJob(req.user, jobId, customer._id);
      if (link.problem) return res.status(link.problem.status).json({ status: 'error', message: link.problem.message });
      job = link.job;
      const hold = await billingHoldProblem(req.user, jobId);
      if (hold) return res.status(409).json(hold);

      // A job ticket already billed is not billed again by accident (a stale
      // Job Tickets page, a second tab, a second person). Billing it in parts
      // stays possible: the client asks for it with allowAdditionalInvoice.
      // Cancelled invoices don't count, as everywhere else.
      if (req.body.allowAdditionalInvoice !== true) {
        const existing = await Invoice.findOne({ ...orgScope(req.user), jobId, status: { $ne: 'cancelled' } })
          .select('invoiceNumber totalAmount status paymentStatus noGst')
          .sort({ createdAt: -1 });
        if (existing) {
          // A No GST bill is not named to a login that may not see it.
          const visible = !existing.noGst || userCan(req.user, 'Invoicing (View No GST)');
          return res.status(409).json({
            status: 'error',
            code: 'JOB_ALREADY_INVOICED',
            message: visible
              ? `This job ticket is already billed on ${existing.invoiceNumber}.`
              : 'This job ticket is already billed.',
            details: visible
              ? { invoiceId: existing._id, invoiceNumber: existing.invoiceNumber, totalAmount: existing.totalAmount, status: existing.status, paymentStatus: existing.paymentStatus }
              : {}
          });
        }
      }
    }

    // Only these fields are taken from the request; everything else is derived.
    // The invoice number is given when the invoice is written.
    const invoiceData = {
      customerId: customer._id,
      customerName: customer.name,
      customerGstNumber: customer.gstNumber,
      customerAddress: customer.address,
      invoiceDate: req.body.invoiceDate || new Date(),
      dueDate: undefined, // set from the payment terms just below
      items: lines,
      ...design,
      discountAmount: totals.discount,
      subtotal: totals.subtotal,
      // The pre-save hook arrives at the same figures from the lines.
      taxableAmount: totals.taxableAmount,
      totalGstAmount: totals.gst,
      totalAmount: totals.total,
      noGst: false,
      isInterState,
      notes: req.body.notes,
      // Older job dialogs send terms_conditions.
      termsAndConditions: req.body.termsAndConditions ?? req.body.terms_conditions,
      userId: req.user._id,
      // The printing team reviews the bill unless its creator may approve bills.
      approval: approvalRules.initialApproval(req.user)
    };
    {
      const { dueDateFor } = require('../utils/paymentTerms');
      const settingsForTerms = await businessSettings(req.user);
      Object.assign(invoiceData, (({ dueDate, paymentTerms, dueDateOverridden }) => ({ dueDate, paymentTerms, dueDateOverridden }))(
        dueDateFor({ invoiceDate: req.body.invoiceDate, requestedDueDate, requested: req.body.paymentTerms, customer, settings: settingsForTerms })
      ));
    }
    {
      const { roundOffFor } = require('../utils/roundOff');
      invoiceData.roundOffAmount = roundOffFor(await businessSettings(req.user), totals.total);
    }
    // No status means a draft (the model's default); the service needs it stated to know no stock is taken.
    invoiceData.status = req.body.status || 'draft';
    // SAC of the design service: as sent, else the job ticket's design charge SAC.
    {
      const sac = String(req.body.designChargeSacCode ?? (req.body.designCharge && typeof req.body.designCharge === 'object' ? req.body.designCharge.sacCode : '') ?? '').trim();
      if (sac) invoiceData.designChargeSacCode = sac;
    }
    // Place of supply: chosen, else from the customer's GSTIN, else (intra-state)
    // the business's own state from its GSTIN or address.
    {
      const { stateCodeOf } = require('../utils/gstStates');
      if (req.body.placeOfSupply && !stateCodeOf(req.body.placeOfSupply)) {
        return res.status(400).json({ status: 'error', message: 'Place of supply must be a GST state code or state name.' });
      }
      const pos = gstPlace.placeOfSupply;
      if (pos) invoiceData.placeOfSupply = pos;
      if (req.body.reverseCharge === true) invoiceData.reverseCharge = true;
    }

    // The job ticket's title is stored with the invoice, so the invoice keeps
    // its job description in lists, search and history even if the job ticket
    // is later deleted. A standalone invoice may carry a label of its own.
    if (job) {
      invoiceData.jobId = job._id;
      invoiceData.jobTitle = job.title;
    } else if (typeof req.body.jobTitle === 'string' && req.body.jobTitle.trim()) {
      invoiceData.jobTitle = req.body.jobTitle.trim();
    }

    // Add dataScope if available
    if (req.user.dataScope) {
      invoiceData.dataScope = req.user.dataScope;
    }

    // The invoice and its stock deduction are written together: if the stock
    // has run out since the check above (another invoice took it), or any
    // write fails, no invoice is created and no stock is taken.
    let invoice;
    try {
      invoice = await createInvoiceWithStock(invoiceData, lines, req.user);
    } catch (error) {
      if (error instanceof InventoryService.InsufficientStockError) {
        const latest = await InventoryService.checkStockAvailability(lines, req.user);
        return res.status(400).json({
          status: 'error',
          message: 'Insufficient stock for invoice items',
          details: error.details,
          stockCheck: latest.items
        });
      }
      if (Invoice.isNumberTaken(error)) {
        return res.status(409).json({
          status: 'error',
          message: 'Several invoices were being numbered at the same moment and this one could not get a number. Please try again.'
        });
      }
      throw error;
    }

    // Populate the created invoice
    const populatedInvoice = await Invoice.findById(invoice._id)
      .populate('customerId', 'name email phone gstNumber')
      .populate('jobId', 'title status');

    ActivityLog.logActivity({
      action: 'Invoice Created',
      description: `Invoice ${invoice.invoiceNumber} was created`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'create',
      severity: 'low',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (create invoice) failed:', err.message));

    res.status(201).json({
      status: 'success',
      message: 'Invoice created successfully',
      data: {
        invoice: populatedInvoice
      }
    });

  } catch (error) {
    console.error('Create invoice error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while creating invoice'
    });
  }
});

// @route   PUT /api/invoices/:id
// @desc    Update invoice
// @access  Private
// Lines, design charge, discount and GST are priced again on the server,
// exactly as on create; totals sent by the client are ignored.
router.put('/:id', protect, requirePermission('Invoicing: Create & Edit'), [
  body('items').optional().isArray().withMessage('Items must be an array'),
  body('invoiceDate').optional({ values: 'falsy' }).isISO8601().withMessage('Invoice date must be a valid date'),
  body('dueDate').optional({ values: 'falsy' }).isISO8601().withMessage('Due date must be a valid date'),
  ...lineValidation
], validate, async (req, res) => {
  try {
    // Check if invoice exists and belongs to user's dataScope
    const findQuery = { _id: req.params.id, ...staffScopeQuery(req.user) };

    const invoice = mongoose.isValidObjectId(req.params.id) ? await Invoice.findOne(findQuery) : null;

    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }

    // The admin may correct any invoice, issued or not; everyone else is held
    // to the draft-only rule below.
    if (invoice.status !== 'draft' && req.user.role !== 'admin') {
      const sameCustomer = (v) => String(idOf(v) || '') === String(invoice.customerId || '');
      const attempted = LOCKED_WHEN_ISSUED.filter((field) => req.body[field] !== undefined && !(field === 'customerId' && sameCustomer(req.body[field])));
      if (attempted.length) return res.status(409).json(ISSUED_LOCKED(invoice, attempted));
    }

    const pricingChanged = ['items', 'designCharge', 'designChargeGstRate', 'discountAmount', 'isInterState']
      .some((field) => req.body[field] !== undefined);
    let newTotal = null;
    if (pricingChanged) {
      // Whatever is not sent is kept: the stored lines keep their GST rates and
      // the design charge its own.
      const items = req.body.items !== undefined ? req.body.items : invoice.items.map((i) => i.toObject());
      const designCharge = req.body.designCharge !== undefined ? req.body.designCharge : invoice.designCharge;
      const designChargeGstRate = req.body.designChargeGstRate !== undefined
        ? req.body.designChargeGstRate
        : (req.body.designCharge && typeof req.body.designCharge === 'object' ? undefined : invoice.designChargeGstRate);
      const discount = req.body.discountAmount !== undefined ? req.body.discountAmount : invoice.discountAmount;
      const isInterState = req.body.isInterState !== undefined ? req.body.isInterState === true : invoice.isInterState === true;
      let pricedItems;
      try {
        pricedItems = await resolveLinePrices(items, { user: req.user, customerId: invoice.customerId, canOverride: userCan(req.user, 'Pricing Master: Override Price'), existing: invoice.items.map((i) => i.toObject()) });
      } catch (e) {
        if (e instanceof PricingError) return res.status(e.status).json({ status: 'error', code: e.code, message: e.message });
        throw e;
      }
      const priced = priceInvoice({ items: pricedItems, designCharge, designChargeGstRate, discount, isInterState, noGst: invoice.noGst === true });
      if (priced.error) {
        return res.status(400).json({ status: 'error', message: priced.error });
      }
      if (priced.lines.length === 0 && priced.design.designCharge <= 0) {
        return res.status(400).json({ status: 'error', message: 'Add an item or a design charge above 0' });
      }
      newTotal = invoice.noGst ? priced.totals.taxableAmount : priced.totals.total;
      // A draft follows the business's round-off setting; an issued invoice's figures are locked by this point.
      invoice.roundOffAmount = require('../utils/roundOff').roundOffFor(await businessSettings(req.user), newTotal);
      newTotal = Math.round((newTotal + invoice.roundOffAmount + Number.EPSILON) * 100) / 100;
      if (newTotal + 0.001 < (invoice.paidAmount || 0)) {
        return res.status(400).json({
          status: 'error',
          message: `The new total (₹${newTotal}) is less than the ₹${invoice.paidAmount} already paid on this invoice.`
        });
      }
      invoice.items = priced.lines;
      invoice.set(priced.design);
      invoice.discountAmount = priced.totals.discount;
      invoice.isInterState = isInterState;
    }

    const customerId = idOf(req.body.customerId);
    if (customerId && String(customerId) !== String(invoice.customerId)) {
      const customer = mongoose.isValidObjectId(customerId)
        ? await Customer.findOne(req.user.dataScope ? { _id: customerId, dataScope: req.user.dataScope } : { _id: customerId, userId: req.user._id })
        : null;
      if (!customer) {
        return res.status(404).json({ status: 'error', message: 'Customer not found' });
      }
      invoice.customerId = customer._id;
      invoice.customerName = customer.name;
      invoice.customerGstNumber = customer.gstNumber;
      invoice.customerAddress = customer.address;
    }

    if (req.body.jobId !== undefined) {
      const jobId = idOf(req.body.jobId);
      // "" or "no-job" unsets the optional job reference.
      invoice.jobId = jobId && mongoose.isValidObjectId(jobId) ? jobId : null;
      // Taken off its job ticket, the invoice no longer carries that job's title.
      if (!invoice.jobId && invoice.isModified('jobId')) invoice.jobTitle = undefined;
    }
    // A job ticket newly linked, or kept while the customer changes, must be
    // this business's and the invoice's customer's. An older invoice saved
    // with another link is left alone while neither changes.
    if (invoice.jobId && (invoice.isModified('jobId') || invoice.isModified('customerId'))) {
      const link = await linkableJob(req.user, invoice.jobId, invoice.customerId);
      if (link.problem) return res.status(link.problem.status).json({ status: 'error', message: link.problem.message });
      if (invoice.isModified('jobId')) {
        const hold = await billingHoldProblem(req.user, invoice.jobId);
        if (hold) return res.status(409).json(hold);
      }
      invoice.jobTitle = link.job.title;
    } else if (invoice.jobId) {
      // The same job ticket: take its current title. One deleted since keeps
      // the title the invoice already has.
      const linked = await Job.findOne({ _id: invoice.jobId, ...orgScope(req.user) }).select('title').lean();
      if (linked) invoice.jobTitle = linked.title;
    }
    if (req.body.invoiceDate) invoice.invoiceDate = req.body.invoiceDate;
    if (req.body.dueDate) invoice.dueDate = req.body.dueDate;
    if (req.body.placeOfSupply !== undefined) {
      const { stateCodeOf } = require('../utils/gstStates');
      const pos = stateCodeOf(req.body.placeOfSupply);
      if (req.body.placeOfSupply && !pos) return res.status(400).json({ status: 'error', message: 'Place of supply must be a GST state code or state name.' });
      invoice.placeOfSupply = pos || undefined;
    }
    if (req.body.reverseCharge !== undefined) invoice.reverseCharge = req.body.reverseCharge === true;
    for (const field of ['notes', 'termsAndConditions', 'paymentTerms']) {
      if (req.body[field] !== undefined) invoice[field] = req.body[field];
    }

    // A changed total moves the payment state with it (the pre-save hook,
    // Invoice.paymentStateFor): a partly paid invoice whose total came down to
    // what was paid is settled, and a settled one whose total went up is partly
    // paid again.

    // Saved only over the version read above: a payment recorded meanwhile
    // moved paidAmount, and the totals here were worked out without it.
    invoice.increment();
    if (req.body.designChargeSacCode !== undefined) {
      const sac = String(req.body.designChargeSacCode || '').trim();
      if (sac && !/^\d{6}$/.test(sac)) return res.status(400).json({ status: 'error', message: 'SAC is 6 digits' });
      invoice.designChargeSacCode = sac || undefined;
    }
    // A reviewed bill whose content changes goes back to the printing team,
    // unless the person editing it may approve bills themselves.
    if (invoice.approval?.status && invoice.approval.status !== 'pending' && invoice.isModified() && !approvalRules.canApprove(req.user)) {
      invoice.approval.status = 'pending';
      invoice.approval.history.push({ action: 'resubmitted', ...approvalRules.actor(req.user), at: new Date(), note: 'Edited after review' });
    }
    try {
      await invoice.save();
    } catch (error) {
      if (error.name === 'VersionError') return res.status(409).json(INVOICE_CHANGED);
      throw error;
    }
    await invoice.populate([
      { path: 'customerId', select: 'name email phone gstNumber' },
      { path: 'jobId', select: 'title status' }
    ]);

    ActivityLog.logActivity({
      action: 'Invoice Updated',
      description: `Invoice ${invoice.invoiceNumber} was updated`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'update',
      changes: { fields: Object.keys(req.body) },
      severity: 'low',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (update invoice) failed:', err.message));

    res.status(200).json({
      status: 'success',
      message: 'Invoice updated successfully',
      data: {
        invoice
      }
    });

  } catch (error) {
    if (error.name === 'ValidationError' || error.name === 'CastError') {
      return res.status(400).json({ status: 'error', message: error.message });
    }
    console.error('Update invoice error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while updating invoice'
    });
  }
});

// @route   DELETE /api/invoices/:id
// @desc    Delete invoice (soft delete)
// @access  Private
router.delete('/:id', protect, requirePermission('Invoicing: Delete'), async (req, res) => {
  try {
    const findQuery = { _id: req.params.id, ...staffScopeQuery(req.user) };

    const invoice = await Invoice.findOne(findQuery);
    
    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }
    
    // Payments applied must be taken off first, whatever the status.
    const paymentsFirst = await paymentsBlock(invoice, 'delete');
    if (paymentsFirst) return res.status(409).json(paymentsFirst);

    // An issued invoice is a tax document: it is cancelled (keeping its
    // number), never deleted. Only drafts can be removed.
    // The admin may delete an issued invoice too (payments still have to come
    // off first, above).
    if (invoice.status !== 'draft' && req.user.role !== 'admin') {
      return res.status(409).json({
        status: 'error',
        code: 'INVOICE_ISSUED_NOT_DELETABLE',
        message: `Invoice ${invoice.invoiceNumber} has been issued and cannot be deleted. Cancel it instead — it keeps its number — or raise a credit note.`
      });
    }

    // Delete the invoice completely — the version read above, so a payment
    // applied to it in the meantime stops the delete.
    const versionFilter = invoice.__v === undefined ? { __v: { $exists: false } } : { __v: invoice.__v };
    const { deletedCount } = await Invoice.deleteOne({ _id: invoice._id, status: invoice.status, ...versionFilter });
    if (!deletedCount) return res.status(409).json(INVOICE_CHANGED);
    await releaseQuotationForInvoice(invoice, 'invoice_deleted');
    // Stock taken when the draft was saved goes back (same as cancelling).
    await InventoryService.restoreInventoryForCancelledInvoice(invoice._id, req.user).catch((error) =>
      console.error(`Stock of deleted draft ${invoice.invoiceNumber} was not restored:`, error.message));

    ActivityLog.logActivity({
      action: 'Invoice Deleted',
      description: `Invoice ${invoice.invoiceNumber} was deleted${invoice.status !== 'draft' ? ` (was ${invoice.status}, deleted by admin)` : ''}`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'delete',
      severity: 'high',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (delete invoice) failed:', err.message));

    res.status(200).json({
      status: 'success',
      message: 'Invoice deleted successfully'
    });
    
  } catch (error) {
    console.error('Delete invoice error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while deleting invoice'
    });
  }
});

// @route   GET /api/invoices/stats/summary
// @desc    Get invoice statistics
// @access  Private
router.get('/stats/summary', protect, async (req, res) => {
  try {
    // No GST totals only for logins that may see No GST invoices.
    const stats = await Invoice.getInvoiceStats({ $and: [staffScopeQuery(req.user), noGstVisibility(req.user)] });
    
    res.status(200).json({
      status: 'success',
      data: {
        stats: stats[0] || {
          totalInvoices: 0,
          totalAmount: 0,
          paidAmount: 0,
          pendingAmount: 0,
          avgInvoiceValue: 0
        }
      }
    });
    
  } catch (error) {
    console.error('Get invoice stats error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while fetching invoice statistics'
    });
  }
});

// @route   GET /api/invoices/stats/views
// @desc    Counts and amounts behind the invoice list's views
// @access  Private (Invoicing)
router.get('/stats/views', protect, async (req, res) => {
  try {
    // The bills the list shows this login (a designer's job bills included),
    // so each view's count matches its list.
    const base = await invoiceViews.invoiceListScope(req.user);
    const monthStart = invoiceViews.istStartOfMonth();
    const today = startOfToday();
    const issued = { $not: { $in: ['$status', ['draft', 'cancelled']] } };
    // Same rule as SETTLED above.
    const settled = { $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $lte: [{ $ifNull: ['$balanceAmount', 0] }, 0.005] }] };
    // Same rule as the unpaid view and the dashboard (utils/invoiceViews.js).
    const owed = invoiceViews.owedExpr;
    const [row] = await Invoice.aggregate([
      { $match: base },
      {
        $group: {
          _id: null,
          all: { $sum: 1 },
          draft: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
          cancelled: { $sum: { $cond: [{ $eq: ['$status', 'cancelled'] }, 1, 0] } },
          paid: { $sum: { $cond: [{ $and: [issued, settled] }, 1, 0] } },
          unpaid: { $sum: { $cond: [owed, 1, 0] } },
          overdue: { $sum: { $cond: [{ $and: [owed, { $lt: ['$dueDate', today] }] }, 1, 0] } },
          invoiced: { $sum: { $cond: [issued, '$totalAmount', 0] } },
          outstanding: { $sum: { $cond: [owed, { $ifNull: ['$balanceAmount', 0] }, 0] } },
          overdueAmount: { $sum: { $cond: [{ $and: [owed, { $lt: ['$dueDate', today] }] }, { $ifNull: ['$balanceAmount', 0] }, 0] } },
          collected: { $sum: { $cond: [issued, { $ifNull: ['$paidAmount', 0] }, 0] } },
          invoicedThisMonth: { $sum: { $cond: [{ $and: [issued, { $gte: ['$invoiceDate', monthStart] }] }, '$totalAmount', 0] } },
          countThisMonth: { $sum: { $cond: [{ $and: [issued, { $gte: ['$invoiceDate', monthStart] }] }, 1, 0] } }
        }
      }
    ]);
    // paidAmount also includes direct balance entries, including old invoices
    // created before manualPaidAmount was stored. Reconcile against actual
    // completed payment allocations so the UI can explain the difference.
    const paidInvoices = await Invoice.find({ $and: [base, ISSUED, { paidAmount: { $gt: 0 } }] })
      .select('_id invoiceNumber paidAmount')
      .lean();
    const invoiceIds = paidInvoices.map((invoice) => invoice._id);
    const receipts = invoiceIds.length ? await Payment.find({
      status: 'completed',
      $or: [{ invoiceId: { $in: invoiceIds } }, { 'allocations.invoiceId': { $in: invoiceIds } }]
    }).select('invoiceId allocations amount').lean() : [];
    const recordedByInvoice = new Map(invoiceIds.map((id) => [String(id), 0]));
    for (const receipt of receipts) {
      for (const allocation of ledger.allocationsOf(receipt)) {
        const id = String(allocation.invoiceId);
        if (recordedByInvoice.has(id)) recordedByInvoice.set(id, ledger.round2(recordedByInvoice.get(id) + allocation.amount));
      }
    }
    const directEntries = paidInvoices.map((invoice) => ({
      invoiceNumber: invoice.invoiceNumber,
      amount: Math.max(0, ledger.round2(invoice.paidAmount - (recordedByInvoice.get(String(invoice._id)) || 0)))
    })).filter((entry) => entry.amount > 0);
    const recordedOnInvoices = ledger.round2(paidInvoices.reduce((total, invoice) => total + (recordedByInvoice.get(String(invoice._id)) || 0), 0));
    const recordedOutsidePayments = ledger.round2(directEntries.reduce((total, entry) => total + entry.amount, 0));
    const empty = { all: 0, draft: 0, cancelled: 0, paid: 0, unpaid: 0, overdue: 0, invoiced: 0, outstanding: 0, overdueAmount: 0, collected: 0, invoicedThisMonth: 0, countThisMonth: 0 };
    const { _id, ...stats } = row || {};
    res.json({ status: 'success', data: { stats: { ...empty, ...stats, recordedOnInvoices, recordedOutsidePayments, directEntries } } });
  } catch (error) {
    console.error('Invoice view stats error:', error);
    res.status(500).json({ status: 'error', message: 'Server error while fetching invoice statistics' });
  }
});

// @route   PATCH /api/invoices/:id/cancel
// @desc    Cancel invoice and restore inventory
// @access  Private
router.patch('/:id/cancel', protect, async (req, res) => {
  try {
    const findQuery = { _id: req.params.id, ...staffScopeQuery(req.user) };

    const invoice = await Invoice.findOne(findQuery);
    const priorStatus = invoice?.status;
    
    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }
    
    if (invoice.status === 'cancelled') {
      return res.status(400).json({
        status: 'error',
        message: 'Invoice is already cancelled'
      });
    }
    
    const blocked = await paymentsBlock(invoice, 'cancel');
    if (blocked) return res.status(409).json(blocked);

    // Update invoice status — over the version read above, so a payment
    // applied in the meantime stops the cancellation.
    invoice.status = 'cancelled';
    invoice.cancelledAt = new Date();
    invoice.cancelledBy = req.user._id;
    invoice.cancellationReason = (typeof req.body.reason === 'string' && req.body.reason.trim()) || 'Invoice cancelled';
    invoice.increment();
    try {
      await invoice.save();
    } catch (error) {
      if (error.name === 'VersionError') return res.status(409).json(INVOICE_CHANGED);
      throw error;
    }

    await releaseQuotationForInvoice(invoice, 'invoice_cancelled');

    ActivityLog.logActivity({
      action: 'Invoice Cancelled',
      description: `Invoice ${invoice.invoiceNumber} was cancelled`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'cancel',
      severity: 'medium',
      reason: invoice.cancellationReason,
      changes: { before: { status: priorStatus }, after: { status: 'cancelled' } },
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (cancel invoice) failed:', err.message));

    // Restore inventory
    try {
      const restoreResult = await InventoryService.restoreInventoryForCancelledInvoice(
        invoice._id,
        req.user
      );
      if (!restoreResult.success) throw new Error(restoreResult.message);
      
      res.status(200).json({
        status: 'success',
        message: 'Invoice cancelled and inventory restored successfully',
        data: {
          invoice,
          inventoryRestored: restoreResult.success
        }
      });
      
    } catch (inventoryError) {
      console.error('Error restoring inventory:', inventoryError);
      // Durable record + alert: the invoice is cancelled but its stock is not back.
      await require('../utils/transactions').compensation.recordCompensationFailure({
        label: `Invoice ${invoice.invoiceNumber} cancelled but stock not restored`,
        error: inventoryError, undoErrors: [{ step: 1, message: inventoryError.message }], total: 1
      });
      
      res.status(200).json({
        status: 'success',
        message: 'Invoice cancelled but inventory restoration failed',
        data: {
          invoice,
          inventoryRestored: false,
          warning: 'Please manually restore inventory items'
        }
      });
    }
    
  } catch (error) {
    console.error('Cancel invoice error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while cancelling invoice'
    });
  }
});

// @route   PATCH /api/invoices/:id/issue
// @desc    Move a saved draft into issued invoices and receivables
// @access  Private (Invoicing: Create & Edit)
router.patch('/:id/issue', protect, requirePermission('Invoicing: Create & Edit'), async (req, res) => {
  try {
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    }
    const scope = { _id: req.params.id, ...staffScopeQuery(req.user), ...noGstVisibility(req.user) };
    let invoice;
    try {
      invoice = await issueInvoice(scope);
    } catch (error) {
      if (error instanceof IssueError) {
        return res.status(error.status).json({ status: 'error', message: error.message, code: error.code });
      }
      throw error;
    }

    ActivityLog.logActivity({
      action: 'Invoice Issued',
      description: `Invoice ${invoice.invoiceNumber} was issued`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'update',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (issue invoice) failed:', err.message));

    res.json({ status: 'success', message: 'Invoice issued', data: { invoice } });
  } catch (error) {
    console.error('Issue invoice error:', error);
    res.status(500).json({ status: 'error', message: 'Could not issue invoice' });
  }
});

// @route   PATCH /api/invoices/:id/payment-status
// @desc    Balance correction: set the amount recorded straight on the invoice
//          (money received before Carbon, or never entered as a payment):
//          { manualPaidAmount, reason }. Payments applied to the invoice are
//          untouched and still count. Money received now is recorded through
//          POST /api/payments instead, so it has a date, method and reference.
// @access  Private (Invoicing: Correct Balance) — every correction is logged
router.patch('/:id/payment-status', protect, requirePermission('Invoicing: Correct Balance'), async (req, res) => {
  try {
    const { manualPaidAmount, reason } = req.body || {};
    if (manualPaidAmount === undefined) {
      return res.status(400).json({
        status: 'error',
        message: 'Record money received with Record payment, so it has a date, method and reference. To correct an old balance, send manualPaidAmount and a reason.',
        code: 'USE_PAYMENTS'
      });
    }
    const manual = Number(manualPaidAmount);
    if (!Number.isFinite(manual) || manual < 0) {
      return res.status(400).json({ status: 'error', message: 'The amount recorded outside payments must be 0 or more.', code: 'INVALID_AMOUNT' });
    }
    const why = typeof reason === 'string' ? reason.trim() : '';
    if (why.length < 3 || why.length > 500) {
      return res.status(400).json({ status: 'error', message: 'Give a reason for the correction (3 to 500 characters).', code: 'REASON_REQUIRED' });
    }
    if (!mongoose.isValidObjectId(req.params.id)) {
      return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    }

    const { before, after, recorded, previousManual } = await ledger.correctManualPaid(
      { _id: req.params.id, ...staffScopeQuery(req.user), ...noGstVisibility(req.user) },
      manual
    );

    ActivityLog.logActivity({
      action: 'Invoice Balance Corrected',
      description: `${after.invoiceNumber}: amount recorded outside payments ₹${previousManual} → ₹${after.manualPaidAmount} (paid ₹${before.paidAmount} → ₹${after.paidAmount}). Reason: ${why}`,
      entityType: 'invoice',
      entityId: after._id,
      entityName: after.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'update',
      changes: {
        before: { manualPaidAmount: previousManual, paidAmount: before.paidAmount, balanceAmount: before.balanceAmount, paymentStatus: before.paymentStatus },
        after: { manualPaidAmount: after.manualPaidAmount, paidAmount: after.paidAmount, balanceAmount: after.balanceAmount, paymentStatus: after.paymentStatus, reason: why },
        fields: ['manualPaidAmount', 'paidAmount', 'balanceAmount', 'paymentStatus']
      },
      metadata: { reason: why, recordedPayments: recorded },
      severity: 'high',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (invoice balance correction) failed:', err.message));

    const updatedInvoice = await Invoice.findById(after._id)
      .populate('customerId', 'name email phone gstNumber')
      .populate('jobId', 'title status');

    res.status(200).json({
      status: 'success',
      message: 'Balance corrected',
      data: {
        invoice: updatedInvoice,
        paymentSummary: { recordedAmount: recorded, manualPaidAmount: after.manualPaidAmount }
      }
    });
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ status: 'error', message: error.message, code: error.code });
    }
    console.error('Balance correction error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while correcting the balance'
    });
  }
});

// @route   GET /api/invoices/:id/movements
// @desc    Get inventory movements for an invoice
// @access  Private
router.get('/:id/movements', protect, async (req, res) => {
  try {
    const invoice = mongoose.isValidObjectId(req.params.id)
      ? await Invoice.findOne({ _id: req.params.id, ...staffScopeQuery(req.user), ...noGstVisibility(req.user) })
      : null;
    
    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }
    
    const movements = await InventoryService.getMovementHistory(req.user, {
      referenceType: 'invoice',
      referenceId: req.params.id
    });
    
    res.status(200).json({
      status: 'success',
      data: {
        movements
      }
    });
    
  } catch (error) {
    console.error('Get invoice movements error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Server error while fetching invoice movements'
    });
  }
});

// @route   GET /api/invoices/:id/pdf
// @desc    Generate and download invoice PDF
// @access  Private
router.get('/:id/pdf', protect, async (req, res) => {
  try {
    const userId = req.user._id;
    const invoiceId = req.params.id;

    console.log('📄 PDF request for invoice:', invoiceId, 'by user:', userId);

    const invoice = await Invoice.findOne({ $and: [{ _id: invoiceId }, await invoiceReadScope(req.user), noGstVisibility(req.user)] })
    .populate('customerId', 'name email phone address gstNumber')
    .populate('jobId', 'title');

    if (!invoice) {
      console.log('⚠️  Invoice not found:', invoiceId);
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }
    // "Invoicing: Download PDF" is checked here, not only in the screens; a
    // bill not yet approved by the printing team only reaches reviewers.
    const pdfProblem = approvalRules.pdfAccessProblem(req.user, invoice);
    if (pdfProblem) return res.status(pdfProblem.status).json(pdfProblem.body);

    console.log('✅ Invoice found:', invoice.invoiceNumber);

    // Get company information from settings
    const companyInfoResult = await getCompanyInfo(req.user);
    
    if (!companyInfoResult.isConfigured) {
      return res.status(400).json({
        status: 'error',
        message: companyInfoResult.error,
        code: 'COMPANY_NOT_CONFIGURED'
      });
    }

    console.log('🔄 Generating PDF from HTML template...');
    const pdfBuffer = await PDFService.generateInvoicePDFFromHTML(invoice, companyInfoResult);

    if (!pdfBuffer || pdfBuffer.length === 0) {
      console.error('❌ PDF buffer is empty');
      return res.status(500).json({
        status: 'error',
        message: 'Failed to generate PDF - empty buffer'
      });
    }

    console.log('✅ PDF generated successfully, size:', pdfBuffer.length, 'bytes');

    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="Invoice_${invoice.invoiceNumber}.pdf"`);
    res.setHeader('Content-Length', pdfBuffer.length);
    res.send(pdfBuffer);

    console.log('✅ PDF sent to client for invoice:', invoice.invoiceNumber);

  } catch (error) {
    console.error('❌ PDF generation error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to generate PDF: ' + error.message
    });
  }
});

// @route   POST /api/invoices/:id/share-link
// @desc    A link that opens this one invoice's PDF without an ERP login (for Share / copy link).
//          Unpaid and partly paid bills are exactly what gets shared, so any issued bill qualifies;
//          a draft (no official number yet) and a cancelled bill do not.
// @access  Private ("Invoicing: Download PDF")
router.post('/:id/share-link', protect, async (req, res) => {
  try {
    const pdfProblem = approvalRules.pdfAccessProblem(req.user);
    if (pdfProblem) return res.status(pdfProblem.status).json(pdfProblem.body);
    if (!mongoose.isValidObjectId(req.params.id)) return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    const invoice = await Invoice.findOne({ $and: [{ _id: req.params.id }, await invoiceReadScope(req.user), noGstVisibility(req.user)] }).select('invoiceNumber status');
    if (!invoice) return res.status(404).json({ status: 'error', message: 'Invoice not found' });
    if (invoice.status === 'draft') return res.status(409).json({ status: 'error', code: 'INVOICE_NOT_ISSUED', message: 'Issue the invoice before sharing it: a draft has no invoice number yet.' });
    if (invoice.status === 'cancelled') return res.status(409).json({ status: 'error', code: 'INVOICE_CANCELLED', message: 'This invoice is cancelled and cannot be shared.' });
    const company = await getCompanyInfo(req.user);
    if (!company.isConfigured) return res.status(400).json({ status: 'error', message: company.error, code: 'COMPANY_NOT_CONFIGURED' });
    const { url, expiresAt } = shareUrl(req, invoice._id);
    ActivityLog.logActivity({
      action: 'Invoice Share Link Created', description: `A share link for invoice ${invoice.invoiceNumber} was created`,
      entityType: 'invoice', entityId: invoice._id, entityName: invoice.invoiceNumber,
      performedBy: req.user._id, performedByName: req.user.fullName, actionType: 'send', severity: 'low', userId: req.user._id, dataScope: req.user.dataScope
    }).catch((err) => console.error('Activity log (invoice share link) failed:', err.message));
    res.json({ status: 'success', data: { url, expiresAt, invoiceNumber: invoice.invoiceNumber, fileName: `Invoice_${invoice.invoiceNumber}.pdf` } });
  } catch (error) {
    console.error('Invoice share link error:', error);
    res.status(500).json({ status: 'error', message: 'Could not create the share link' });
  }
});

// @route   POST /api/invoices/:id/send-email
// @desc    Send invoice via email
// @access  Private
router.post('/:id/send-email', protect, requirePermission('Invoicing: Send Email'), [
  body('email').isEmail().withMessage('Valid email is required'),
  body('message').optional({ values: 'falsy' }).isString().trim()
], validate, async (req, res) => {
  try {
    const invoiceId = req.params.id;
    const { email, message } = req.body;

    const query = { _id: invoiceId, ...staffScopeQuery(req.user), ...noGstVisibility(req.user) };

    let invoice = await Invoice.findOne(query)
      .populate('customerId', 'name email phone address gstNumber')
      .populate('jobId', 'title');

    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }

    // Get company information from settings
    const companyInfoResult = await getCompanyInfo(req.user);
    
    if (!companyInfoResult.isConfigured) {
      return res.status(400).json({
        status: 'error',
        message: companyInfoResult.error,
        code: 'COMPANY_NOT_CONFIGURED'
      });
    }

    // A draft is issued before it is sent: the customer's copy carries the official number.
    try {
      ({ invoice } = await issueBeforeSending(invoice, SEND_POPULATE));
    } catch (error) {
      if (error instanceof IssueError) return res.status(error.status).json({ status: 'error', message: error.message, code: error.code });
      throw error;
    }

    // Generate PDF using HTML template
    console.log('📧 Generating PDF for email...');
    const pdfBuffer = await PDFService.generateInvoicePDFFromHTML(invoice, companyInfoResult);

    // Send email with custom message
    console.log('📧 Preparing to send invoice email...');
    const invoiceName = `Invoice_${invoice.invoiceNumber}`;
    await PDFService.sendInvoiceEmail(pdfBuffer, email, invoiceName, message);
    const issueStatusUpdated = await markIssuedAfterDelivery(invoice);

    ActivityLog.logActivity({
      action: 'Invoice Emailed',
      description: `Invoice ${invoice.invoiceNumber} was emailed to ${email}`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'send',
      severity: 'low',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (send invoice email) failed:', err.message));

    res.status(200).json({
      status: 'success',
      message: `Invoice ${invoice.invoiceNumber} sent successfully to ${email}`,
      data: {
        invoiceNumber: invoice.invoiceNumber,
        recipientEmail: email,
        sentAt: new Date(),
        issueStatusUpdated
      }
    });

  } catch (error) {
    console.error('❌ Email sending error:', error);
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to send invoice email'
    });
  }
});

// @route   POST /api/invoices/:id/send-whatsapp
// @desc    Send invoice via WhatsApp using the Meta WhatsApp Business Cloud API
// @access  Private
router.post('/:id/send-whatsapp', protect, requirePermission('WhatsApp: Send Messages'), [
  body('phone').notEmpty().withMessage('Phone number is required'),
  body('metaTemplateName').notEmpty().withMessage('A WhatsApp template is required'),
  body('metaTemplateLanguage').optional({ nullable: true }).isString(),
  body('templateVariableMapping').optional({ nullable: true }).isObject()
], validate, async (req, res) => {
  try {
    const invoiceId = req.params.id;
    const { phone, metaTemplateName, metaTemplateLanguage, templateVariableMapping } = req.body;

    const query = { _id: invoiceId, ...staffScopeQuery(req.user), ...noGstVisibility(req.user) };

    let invoice = await Invoice.findOne(query)
      .populate('customerId', 'name email phone address gstNumber')
      .populate('jobId', 'title');

    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }

    // Get company information from settings
    const companyInfoResult = await getCompanyInfo(req.user);

    if (!companyInfoResult.isConfigured) {
      return res.status(400).json({
        status: 'error',
        message: companyInfoResult.error,
        code: 'COMPANY_NOT_CONFIGURED'
      });
    }

    const settings = await businessSettings(req.user);
    const waIntegration = settings.whatsappIntegration;

    if (!waIntegration?.enabled || !waIntegration?.phoneNumberId || !waIntegration?.accessToken) {
      return res.status(400).json({
        status: 'error',
        message: 'WhatsApp Business API is not configured. Connect it in Settings > WhatsApp before sending invoices.',
        code: 'WHATSAPP_NOT_CONFIGURED'
      });
    }

    // A draft is issued before it is sent: the customer's copy carries the official number.
    try {
      ({ invoice } = await issueBeforeSending(invoice, SEND_POPULATE));
    } catch (error) {
      if (error instanceof IssueError) return res.status(error.status).json({ status: 'error', message: error.message, code: error.code });
      throw error;
    }

    // The message carries a signed link to this one invoice's PDF (utils/invoiceShare.js). It
    // replaces the old public /temp file, whose name could be guessed and which vanished after an hour.
    const { url: pdfUrl } = shareUrl(req, invoice._id);

    const contextData = {
      customerName: invoice.customerId?.name || invoice.customerName || '',
      invoiceNumber: invoice.invoiceNumber,
      totalAmount: invoice.totalAmount.toLocaleString('en-IN'),
      balanceDue: invoice.balanceDue.toLocaleString('en-IN'),
      dueDate: new Date(invoice.dueDate).toLocaleDateString('en-IN'),
      invoiceDate: new Date(invoice.invoiceDate).toLocaleDateString('en-IN'),
      businessName: companyInfoResult.name || 'Our Company',
      invoiceLink: pdfUrl
    };

    const variablesArray = buildTemplateVariables(templateVariableMapping, contextData);

    const whatsappResult = await sendWhatsAppMessage(
      phone,
      `[Meta Template: ${metaTemplateName}]`,
      { templateName: metaTemplateName, languageCode: metaTemplateLanguage, variables: variablesArray },
      waIntegration,
      { invoiceNumber: invoice.invoiceNumber }
    );

    if (!whatsappResult.success) {
      return res.status(400).json({
        status: 'error',
        message: whatsappResult.error || 'Failed to send invoice via WhatsApp'
      });
    }

    const issueStatusUpdated = await markIssuedAfterDelivery(invoice);

    ActivityLog.logActivity({
      action: 'Invoice Sent via WhatsApp',
      description: `Invoice ${invoice.invoiceNumber} was sent via WhatsApp to ${phone}`,
      entityType: 'invoice',
      entityId: invoice._id,
      entityName: invoice.invoiceNumber,
      performedBy: req.user._id,
      performedByName: req.user.fullName,
      actionType: 'send',
      severity: 'low',
      userId: req.user._id,
      dataScope: req.user.dataScope
    }).catch(err => console.error('Activity log (send invoice whatsapp) failed:', err.message));

    res.status(200).json({
      status: 'success',
      message: `Invoice ${invoice.invoiceNumber} sent via WhatsApp`,
      data: {
        invoiceNumber: invoice.invoiceNumber,
        recipientPhone: phone,
        messageId: whatsappResult.messageId,
        sentAt: new Date(),
        issueStatusUpdated
      }
    });

  } catch (error) {
    console.error('❌ WhatsApp sending error:', error);
    res.status(500).json({
      status: 'error',
      message: error.message || 'Failed to send invoice via WhatsApp'
    });
  }
});

// @route   GET /api/invoices/:id/print-data
// @desc    Get invoice data formatted for printing
// @access  Private
router.get('/:id/print-data', protect, async (req, res) => {
  try {
    const userId = req.user._id;
    const invoiceId = req.params.id;

    const invoice = await Invoice.findOne({ $and: [{ _id: invoiceId }, await invoiceReadScope(req.user), noGstVisibility(req.user)] })
    .populate('customerId', 'name email phone address gstNumber')
    .populate('jobId', 'title');

    if (!invoice) {
      return res.status(404).json({
        status: 'error',
        message: 'Invoice not found'
      });
    }
    {
      const pdfProblem = approvalRules.pdfAccessProblem(req.user, invoice);
      if (pdfProblem) return res.status(pdfProblem.status).json(pdfProblem.body);
    }

    // Get company information from settings
    const companyInfoResult = await getCompanyInfo(req.user);
    
    if (!companyInfoResult.isConfigured) {
      return res.status(400).json({
        status: 'error',
        message: companyInfoResult.error,
        code: 'COMPANY_NOT_CONFIGURED'
      });
    }

    res.status(200).json({
      status: 'success',
      data: {
        invoice,
        companyInfo: companyInfoResult
      }
    });

  } catch (error) {
    console.error('Print data error:', error);
    res.status(500).json({
      status: 'error',
      message: 'Failed to get print data'
    });
  }
});

module.exports = router;
// Exposed so other routes (e.g. payment reminders, for PDF attachments) can build the same
// company-info shape PDFService.generateInvoicePDFFromHTML expects, without duplicating it.
module.exports.getCompanyInfo = getCompanyInfo;
module.exports.withOutstanding = withOutstanding;
