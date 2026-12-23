const Invoice = require('../../models/Invoice');
const Customer = require('../../models/Customer');
const Job = require('../../models/Job');
const Inventory = require('../../models/Inventory');
const { userCan } = require('../../middleware/requirePermission');
const { orgScope } = require('../../utils/accessScope');
const { jobScope } = require('../../utils/jobAccess');
const invoiceViews = require('../../utils/invoiceViews');
const { PAGES } = require('../../config/aiPages');
const { ACTIONS, propose } = require('./actions');

/*
  What the assistant can do. Every tool is read-only and runs as the caller:
  it checks their permission first and filters records with the same scopes
  the pages use, so the assistant can never show more than the app would.

  A tool returns { result, block? }. `result` goes back to the model;
  `block` is the table/figures the app draws — taken straight from the
  database, never from the model's words, so numbers can't be invented.
*/
const MAX_ROWS = 15;
const escapeRegex = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const limitOf = (n) => Math.min(Math.max(parseInt(n, 10) || 10, 1), MAX_ROWS);
const inr = (n) => `₹${round2(n).toLocaleString('en-IN')}`;
const day = (d) => (d ? new Date(d).toISOString().slice(0, 10) : '');
const denied = (what) => ({ result: { error: `This login is not allowed to view ${what}.` } });
const anyOf = (user, p) => (Array.isArray(p) ? p.some((x) => userCan(user, x)) : userCan(user, p));

const allowedPages = (user) => PAGES.filter((p) => anyOf(user, p.permission));

const TOOLS = [
  {
    name: 'open_page',
    description: 'Open a page of the app for the user. Use when they ask to see, open or go to a screen, or to manage something (create, edit) that needs a page. Do not use it when a data tool answers the question.',
    input_schema: {
      type: 'object',
      properties: { href: { type: 'string', description: 'Path of the page, exactly as listed in the system prompt.' } },
      required: ['href']
    },
    async run(user, { href }) {
      const page = allowedPages(user).find((p) => p.href === href);
      if (!page) return { result: { error: 'That page does not exist or this login cannot open it.' } };
      return { result: { opened: page.title }, navigate: { href: page.href, title: page.title } };
    }
  },
  {
    name: 'propose_action',
    description: 'Propose a change for the person to confirm: add a customer (create_customer: name, phone?, email?, company?) or move a job to another stage (update_job_status: jobId from list_jobs, jobTitle, status). Nothing happens until they confirm; after calling this, tell them briefly what you will do and ask them to confirm. Never claim it is done.',
    input_schema: {
      type: 'object',
      properties: {
        action: { type: 'string', enum: Object.keys(ACTIONS) },
        params: { type: 'object', description: 'Fields of the action.' },
        summary: { type: 'string', description: 'One short sentence, in the person\'s language, saying what will be done.' }
      },
      required: ['action', 'params', 'summary']
    },
    async run(user, { action, params, summary }) {
      const p = propose(user, action, params);
      if (p.error) return { result: { error: p.error } };
      return {
        result: { awaiting_confirmation: true },
        block: { type: 'confirm', title: p.title, summary: String(summary || p.title).slice(0, 300), token: p.token, details: p.details }
      };
    }
  },
  {
    name: 'invoice_summary',
    description: 'Totals for sales invoices: how much is owed (outstanding), how much of it is overdue, amount invoiced and collected, and bill counts.',
    input_schema: { type: 'object', properties: {} },
    async run(user) {
      if (!userCan(user, 'Invoicing')) return denied('invoices');
      const base = await invoiceViews.invoiceListScope(user);
      const today = invoiceViews.istStartOfToday();
      const month = invoiceViews.istStartOfMonth();
      const issued = { $not: { $in: ['$status', ['draft', 'cancelled']] } };
      const owed = invoiceViews.owedExpr;
      const [row] = await Invoice.aggregate([
        { $match: base },
        { $group: {
          _id: null,
          unpaidCount: { $sum: { $cond: [owed, 1, 0] } },
          outstanding: { $sum: { $cond: [owed, { $ifNull: ['$balanceAmount', 0] }, 0] } },
          overdueCount: { $sum: { $cond: [{ $and: [owed, { $lt: ['$dueDate', today] }] }, 1, 0] } },
          overdueAmount: { $sum: { $cond: [{ $and: [owed, { $lt: ['$dueDate', today] }] }, { $ifNull: ['$balanceAmount', 0] }, 0] } },
          invoicedThisMonth: { $sum: { $cond: [{ $and: [issued, { $gte: ['$invoiceDate', month] }] }, '$totalAmount', 0] } },
          billsThisMonth: { $sum: { $cond: [{ $and: [issued, { $gte: ['$invoiceDate', month] }] }, 1, 0] } },
          collected: { $sum: { $cond: [issued, { $ifNull: ['$paidAmount', 0] }, 0] } }
        } }
      ]);
      const s = row || {};
      const figures = [
        { label: 'Outstanding', value: inr(s.outstanding) },
        { label: 'Overdue', value: inr(s.overdueAmount), note: `${s.overdueCount || 0} bills` },
        { label: 'Unpaid bills', value: String(s.unpaidCount || 0) },
        { label: 'Invoiced this month', value: inr(s.invoicedThisMonth), note: `${s.billsThisMonth || 0} bills` },
        { label: 'Collected (all time)', value: inr(s.collected) }
      ];
      return {
        result: { outstanding: round2(s.outstanding), overdueAmount: round2(s.overdueAmount), overdueCount: s.overdueCount || 0, unpaidCount: s.unpaidCount || 0, invoicedThisMonth: round2(s.invoicedThisMonth), billsThisMonth: s.billsThisMonth || 0, collected: round2(s.collected) },
        block: { type: 'stats', title: 'Invoice summary', items: figures, href: '/invoices' }
      };
    }
  },
  {
    name: 'list_invoices',
    description: 'List sales invoices, newest first. Use for "unpaid / overdue / paid invoices", invoices of a customer, or invoices in a date range.',
    input_schema: {
      type: 'object',
      properties: {
        filter: { type: 'string', enum: ['unpaid', 'overdue', 'paid', 'draft', 'all'], description: 'Which bills. Default all.' },
        customer: { type: 'string', description: 'Part of the customer name.' },
        from: { type: 'string', description: 'Invoice date on/after, YYYY-MM-DD.' },
        to: { type: 'string', description: 'Invoice date on/before, YYYY-MM-DD.' },
        limit: { type: 'integer', description: `Rows, up to ${MAX_ROWS}.` }
      }
    },
    async run(user, input) {
      if (!userCan(user, 'Invoicing')) return denied('invoices');
      const and = [await invoiceViews.invoiceListScope(user)];
      const filter = input.filter || 'all';
      if (filter === 'unpaid') and.push(invoiceViews.owed());
      else if (filter === 'overdue') and.push(invoiceViews.overdue());
      else if (filter === 'paid') and.push({ status: { $nin: ['draft', 'cancelled'] }, paymentStatus: 'paid', balanceAmount: { $lte: 0.005 } });
      else if (filter === 'draft') and.push({ status: 'draft' });
      else and.push({ status: { $ne: 'cancelled' } });
      if (input.customer) and.push({ customerName: { $regex: escapeRegex(String(input.customer).slice(0, 80)), $options: 'i' } });
      const range = {};
      if (/^\d{4}-\d{2}-\d{2}$/.test(input.from || '')) range.$gte = new Date(`${input.from}T00:00:00+05:30`);
      if (/^\d{4}-\d{2}-\d{2}$/.test(input.to || '')) range.$lte = new Date(`${input.to}T23:59:59+05:30`);
      if (range.$gte || range.$lte) and.push({ invoiceDate: range });
      const query = { $and: and };
      const [rows, total] = await Promise.all([
        Invoice.find(query).select('invoiceNumber draftNumber customerName totalAmount balanceAmount status paymentStatus invoiceDate dueDate').sort({ invoiceDate: -1 }).limit(limitOf(input.limit)).lean(),
        Invoice.countDocuments(query)
      ]);
      const data = rows.map((r) => ({
        number: r.invoiceNumber || r.draftNumber || '',
        customer: r.customerName || '',
        date: day(r.invoiceDate),
        due: day(r.dueDate),
        total: round2(r.totalAmount),
        balance: round2(r.balanceAmount),
        status: r.status === 'draft' || r.status === 'cancelled' ? r.status : r.paymentStatus
      }));
      return {
        result: { total, shown: data.length, invoices: data },
        block: {
          type: 'table', title: `Invoices (${filter})`, total, href: '/invoices',
          columns: [
            { key: 'number', label: 'Invoice' }, { key: 'customer', label: 'Customer' }, { key: 'date', label: 'Date' },
            { key: 'total', label: 'Total', format: 'money' }, { key: 'balance', label: 'Balance', format: 'money' }, { key: 'status', label: 'Status', format: 'badge' }
          ],
          rows: data
        }
      };
    }
  },
  {
    name: 'list_customers',
    description: 'Find customers by name, company, email or phone.',
    input_schema: {
      type: 'object',
      properties: { search: { type: 'string' }, limit: { type: 'integer', description: `Rows, up to ${MAX_ROWS}.` } }
    },
    async run(user, input) {
      if (!(userCan(user, 'Customers') || userCan(user, 'Jobs') || userCan(user, 'Invoicing') || userCan(user, 'Quotations'))) return denied('customers');
      const scope = user.dataScope ? { dataScope: user.dataScope } : { userId: user._id };
      const query = { ...scope };
      if (input.search) {
        const rx = { $regex: escapeRegex(String(input.search).slice(0, 80)), $options: 'i' };
        query.$or = ['name', 'company', 'email', 'phone'].map((f) => ({ [f]: rx }));
      }
      const [rows, total] = await Promise.all([
        Customer.find(query).select('name company phone email status').sort({ name: 1 }).limit(limitOf(input.limit)).lean(),
        Customer.countDocuments(query)
      ]);
      const data = rows.map((c) => ({ name: c.name || '', company: c.company || '', phone: c.phone || '', email: c.email || '' }));
      return {
        result: { total, shown: data.length, customers: data },
        block: {
          type: 'table', title: 'Customers', total, href: '/customers',
          columns: [{ key: 'name', label: 'Name' }, { key: 'company', label: 'Company' }, { key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }],
          rows: data
        }
      };
    }
  },
  {
    name: 'list_jobs',
    description: 'List job tickets. "open" means not yet completed, delivered or cancelled.',
    input_schema: {
      type: 'object',
      properties: {
        status: { type: 'string', enum: ['open', 'overdue', 'inquiry', 'quotation_sent', 'quotation_approved', 'design_in_progress', 'design_approved', 'production_ready', 'ready_for_print', 'quality_check', 'completed', 'delivered', 'cancelled'], description: 'Default open.' },
        priority: { type: 'string', enum: ['low', 'medium', 'high', 'urgent'] },
        search: { type: 'string', description: 'Text in the job title.' },
        limit: { type: 'integer', description: `Rows, up to ${MAX_ROWS}.` }
      }
    },
    async run(user, input) {
      if (!userCan(user, 'Jobs')) return denied('jobs');
      const CLOSED = ['completed', 'delivered', 'cancelled'];
      const status = input.status || 'open';
      const query = { ...jobScope(user) };
      if (status === 'open') query.status = { $nin: CLOSED };
      else if (status === 'overdue') { query.status = { $nin: CLOSED }; query.dueDate = { $lt: invoiceViews.istStartOfToday() }; }
      else query.status = status;
      if (input.priority) query.priority = input.priority;
      if (input.search) query.title = { $regex: escapeRegex(String(input.search).slice(0, 80)), $options: 'i' };
      const [rows, total] = await Promise.all([
        Job.find(query).select('title status priority dueDate customerId').populate('customerId', 'name company').sort({ dueDate: 1, createdAt: -1 }).limit(limitOf(input.limit)).lean(),
        Job.countDocuments(query)
      ]);
      const ids = rows.map((j) => String(j._id));
      const data = rows.map((j) => ({
        title: j.title || '',
        customer: j.customerId?.name || j.customerId?.company || '',
        status: String(j.status || '').replace(/_/g, ' '),
        priority: j.priority || '',
        due: day(j.dueDate)
      }));
      return {
        result: { total, shown: data.length, jobs: data.map((j, i) => ({ id: ids[i], ...j })) },
        block: {
          type: 'table', title: `Jobs (${status.replace(/_/g, ' ')})`, total, href: '/jobs',
          columns: [{ key: 'title', label: 'Job' }, { key: 'customer', label: 'Customer' }, { key: 'status', label: 'Stage' }, { key: 'priority', label: 'Priority' }, { key: 'due', label: 'Due' }],
          rows: data
        }
      };
    }
  },
  {
    name: 'low_stock',
    description: 'Inventory (paper & stock) items at or below their minimum level, lowest first.',
    input_schema: { type: 'object', properties: { limit: { type: 'integer', description: `Rows, up to ${MAX_ROWS}.` } } },
    async run(user, input) {
      if (!userCan(user, 'Inventory')) return denied('inventory');
      const query = { ...orgScope(user), status: 'active', $expr: { $lte: ['$quantity', '$minStockLevel'] } };
      const [rows, total] = await Promise.all([
        Inventory.find(query).select('name quantity unit minStockLevel').sort({ quantity: 1 }).limit(limitOf(input.limit)).lean(),
        Inventory.countDocuments(query)
      ]);
      const data = rows.map((i) => ({ name: i.name, quantity: i.quantity, unit: i.unit, minimum: i.minStockLevel }));
      return {
        result: { total, shown: data.length, items: data },
        block: {
          type: 'table', title: 'Low stock', total, href: '/inventory',
          columns: [{ key: 'name', label: 'Item' }, { key: 'quantity', label: 'In stock' }, { key: 'unit', label: 'Unit' }, { key: 'minimum', label: 'Minimum' }],
          rows: data
        }
      };
    }
  }
];

module.exports = { TOOLS, allowedPages };
