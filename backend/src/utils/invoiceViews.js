const { userCan } = require('../middleware/requirePermission');
const { invoiceReadScope } = require('./invoiceScope');

/*
  One definition of "unpaid" and "overdue" bills, and of which bills a login
  sees in the bill list — shared by the invoice list, its view counts and the
  dashboard, so the dashboard's figures always match the list they open.

  Days are India's calendar days whatever the server's clock (the API runs in
  UTC): a bill due yesterday in India is overdue from midnight India time.
*/
const IST_MS = 330 * 60 * 1000;

/** 00:00 India time today (or on the India day of `now`), as a Date. */
function istStartOfToday(now = Date.now()) {
  const day = new Date(now + IST_MS).toISOString().slice(0, 10);
  return new Date(Date.parse(`${day}T00:00:00Z`) - IST_MS);
}

/** 00:00 India time on the 1st of the current India month. */
function istStartOfMonth(now = Date.now()) {
  const month = new Date(now + IST_MS).toISOString().slice(0, 7);
  return new Date(Date.parse(`${month}-01T00:00:00Z`) - IST_MS);
}

/** A No-GST bill only for logins allowed to see those. */
const noGstVisibility = (user) => (userCan(user, 'Invoicing (View No GST)') ? {} : { noGst: { $ne: true } });

/** The bills a login sees in the bill list (an $and-safe filter). */
async function invoiceListScope(user) {
  return { $and: [await invoiceReadScope(user), noGstVisibility(user)] };
}

// A draft, cancelled or refunded bill is not owed.
const NOT_OWED = ['draft', 'cancelled', 'refunded'];
/*
  Paid means marked paid with nothing left due. Older invoices could be
  marked paid with no money recorded (the old payment-status dialog); they
  still owe their balance, so they count as unpaid until the money is recorded.
*/
const owed = () => ({ status: { $nin: NOT_OWED }, $or: [{ paymentStatus: { $ne: 'paid' } }, { balanceAmount: { $gt: 0.005 } }] });
const overdue = (now) => ({ $and: [owed(), { dueDate: { $lt: istStartOfToday(now) } }] });

/** The same rule for an aggregation: true when the document is owed. */
const owedExpr = {
  $and: [
    { $not: { $in: ['$status', NOT_OWED] } },
    { $not: [{ $and: [{ $eq: ['$paymentStatus', 'paid'] }, { $lte: [{ $ifNull: ['$balanceAmount', 0] }, 0.005] }] }] }
  ]
};

module.exports = { IST_MS, istStartOfToday, istStartOfMonth, noGstVisibility, invoiceListScope, NOT_OWED, owed, overdue, owedExpr };
