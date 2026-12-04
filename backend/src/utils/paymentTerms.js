'use strict';

/**
 * Payment terms → invoice due date. The due date is the invoice date plus the
 * terms' days, never a production or delivery date. Terms come from, in
 * order: the ones chosen on the invoice, the customer's own terms, the
 * business default (Settings.defaultPaymentTermsDays, 30 when unset).
 * A due date typed by the user is honoured and recorded as an override.
 */
const PRESETS = { 'Due on receipt': 0, 'Net 7': 7, 'Net 15': 15, 'Net 30': 30, 'Net 45': 45, 'Net 60': 60, 'Net 90': 90 };
const labelFor = (days) => (Object.entries(PRESETS).find(([, d]) => d === days)?.[0]) || `Net ${days}`;
const daysOk = (d) => Number.isInteger(d) && d >= 0 && d <= 365;

function daysFromLabel(label) {
  if (label === undefined || label === null || label === '') return null;
  if (label in PRESETS) return PRESETS[label];
  const m = /^net\s*(\d{1,3})$/i.exec(String(label).trim());
  return m ? Number(m[1]) : null;
}

/** { days, label, source } */
function resolveTerms({ requested, customer, settings } = {}) {
  const asked = daysFromLabel(requested);
  if (asked !== null && daysOk(asked)) return { days: asked, label: labelFor(asked), source: 'invoice' };
  const own = customer?.paymentTermsDays;
  if (daysOk(own)) return { days: own, label: labelFor(own), source: 'customer' };
  const def = settings?.defaultPaymentTermsDays;
  const days = daysOk(def) ? def : 30;
  return { days, label: labelFor(days), source: 'business' };
}

const addDays = (date, days) => { const d = new Date(date); d.setUTCDate(d.getUTCDate() + days); return d; };

/**
 * @returns {{ dueDate: Date, paymentTerms: string, termsSource: string, dueDateOverridden: boolean }}
 */
function dueDateFor({ invoiceDate, requestedDueDate, ...terms }) {
  const base = invoiceDate ? new Date(invoiceDate) : new Date();
  const t = resolveTerms(terms);
  const computed = addDays(base, t.days);
  if (requestedDueDate) {
    const typed = new Date(requestedDueDate);
    if (!Number.isNaN(typed.getTime())) {
      const same = typed.toISOString().slice(0, 10) === computed.toISOString().slice(0, 10);
      if (!same) {
        const diff = Math.round((typed - base) / 864e5);
        return { dueDate: typed, paymentTerms: diff >= 0 && diff <= 365 ? labelFor(diff) : 'Custom', termsSource: 'override', dueDateOverridden: true };
      }
    }
  }
  return { dueDate: computed, paymentTerms: t.label, termsSource: t.source, dueDateOverridden: false };
}

module.exports = { PRESETS, resolveTerms, dueDateFor, daysFromLabel, labelFor, daysOk };
