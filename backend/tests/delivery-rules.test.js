/** Deterministic IST/UTC boundary tests for the overdue rule (fixed clocks, no database). */
const { businessToday, overdueFilter, OPEN } = require('../src/utils/deliveryRules');
const { lineProgress } = require('../src/services/deliverySync');

const iso = (d) => d.toISOString();

test('business day rolls over at 18:30Z (midnight IST)', () => {
  expect(iso(businessToday(new Date('2026-11-27T18:29:59.999Z')))).toBe('2026-11-27T00:00:00.000Z');
  expect(iso(businessToday(new Date('2026-11-27T18:30:00.000Z')))).toBe('2026-11-28T00:00:00.000Z');
  expect(iso(businessToday(new Date('2026-11-28T00:00:00.000Z')))).toBe('2026-11-28T00:00:00.000Z');
  expect(iso(businessToday(new Date('2026-12-31T18:30:00.000Z')))).toBe('2027-01-01T00:00:00.000Z');
});

test('overdueFilter: open and strictly before today (IST); delivered/failed/cancelled never match', () => {
  const today = businessToday(new Date('2026-11-27T18:30:00.000Z')); // 28 Nov IST
  const f = overdueFilter(today);
  expect(f.status.$in).toEqual(OPEN);
  expect(OPEN).not.toContain('delivered');
  expect(OPEN).not.toContain('cancelled');
  expect(OPEN).not.toContain('failed');
  expect(iso(f.deliveryDate.$lt)).toBe('2026-11-28T00:00:00.000Z');
  // A delivery dated 27 Nov is overdue at 18:30Z on the 27th; one dated 28 Nov is not.
  const dated = (s) => new Date(`${s}T00:00:00.000Z`);
  expect(dated('2026-11-27') < f.deliveryDate.$lt).toBe(true);
  expect(dated('2026-11-28') < f.deliveryDate.$lt).toBe(false);
  // Just before the boundary the 27th is still "today", not overdue.
  const before = overdueFilter(businessToday(new Date('2026-11-27T18:29:59.999Z')));
  expect(dated('2026-11-27') < before.deliveryDate.$lt).toBe(false);
});

test('per-line progress: explicit lines, totals fill in order, legacy delivery completes the rest', () => {
  const job = { orderLines: [{ productName: 'A', copies: 100 }, { productName: 'B', copies: 50 }] };
  let p = lineProgress(job, [{ deliveredItems: [{ key: 0, quantity: 40 }] }]);
  expect(p.map((l) => [l.delivered, l.remaining])).toEqual([[40, 60], [0, 50]]);
  p = lineProgress(job, [{ deliveredQuantity: 120 }]);
  expect(p.map((l) => [l.delivered, l.remaining])).toEqual([[100, 0], [20, 30]]);
  p = lineProgress(job, [{}]);
  expect(p.every((l) => l.remaining === 0)).toBe(true);
});
