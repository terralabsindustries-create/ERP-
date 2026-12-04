'use strict';

/**
 * One definition of "overdue delivery", used by Dispatch (list counts) and the
 * Dashboard so the two always agree.
 *
 * A delivery is overdue when it is still open (scheduled or in transit) and
 * its delivery DAY has ended — i.e. its date is before today in business time
 * (India, UTC+05:30). Delivered, failed and cancelled deliveries are never
 * overdue. Dates are stored as midnight UTC of the calendar date.
 */
const OPEN = ['scheduled', 'in_transit'];
const IST_MS = 5.5 * 3600e3;

/** Today's calendar date in India as midnight UTC. */
function businessToday(now = new Date()) {
  const d = new Date(now.getTime() + IST_MS);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

const overdueFilter = (today = businessToday()) => ({ status: { $in: OPEN }, deliveryDate: { $lt: today } });

module.exports = { OPEN, businessToday, overdueFilter };
