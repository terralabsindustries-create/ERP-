'use strict';

/**
 * Optional invoice round-off, OFF by default (Settings.invoiceRoundOff).
 * When on, the invoice total is rounded to the nearest rupee and the
 * difference is stored on the invoice as `roundOffAmount` (positive or
 * negative, at most ±0.50): taxable value and GST are never touched, the
 * round-off is shown as its own line, and ledgers/Tally book it to a round-off
 * account. Money stays at two decimals; unit rates keep full precision.
 */
const round2 = (n) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;

const enabledIn = (settings) => settings?.invoiceRoundOff?.enabled === true;

/** The adjustment for a pre-round-off total (0 when disabled). */
function roundOffFor(settings, total) {
  if (!enabledIn(settings)) return 0;
  const rounded = Math.round(Number(total));
  return round2(rounded - Number(total));
}

module.exports = { roundOffFor, enabledIn, round2 };
