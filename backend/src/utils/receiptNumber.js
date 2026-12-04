'use strict';

/**
 * Customer-facing receipt numbers: prefix + period + running number
 * (RCT-2627-0001), one series per business, configured in Settings → Document
 * numbering (receipt: { prefix, reset, padding }). The counter is one atomic
 * write (NumberSequence), so simultaneous payments never share a number.
 * The internal unique id (Payment.paymentId) is separate and never shown to
 * customers; payments recorded before this keep their old references.
 */
const mongoose = require('mongoose');
const { financialYearOf } = require('./financialYear');

const DEFAULTS = { prefix: 'RCT-', reset: 'financial_year', padding: 4 };

async function nextReceiptNumber(user, { date = new Date(), session } = {}) {
  const scope = user.dataScope ? { dataScope: user.dataScope } : { userId: user._id };
  const numbering = await mongoose.model('DocumentNumbering').findOne(scope).session(session || null).lean().catch(() => null);
  const cfg = { ...DEFAULTS, ...(numbering?.receipt || {}) };
  const period = cfg.reset === 'monthly'
    ? `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`
    : financialYearOf(date).code;
  const prefix = `${cfg.prefix}${period}-`;
  const key = `receipt:${user.dataScope || user._id}:${prefix}`;
  const seq = await mongoose.model('NumberSequence').nextAfter(key, 0, { session });
  return `${prefix}${String(seq).padStart(cfg.padding || 4, '0')}`;
}

module.exports = { nextReceiptNumber, DEFAULTS };
