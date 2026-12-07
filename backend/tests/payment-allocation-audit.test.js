const { analyse } = require('../scripts/auditPaymentAllocations');
const { withOutstanding } = require('../src/routes/invoices');

const oid = (n) => `64b00000000000000000000${n}`;
const inv = (n, extra = {}) => ({ _id: oid(n), invoiceNumber: `I${n}`, customerId: 'c1', customerName: 'C1', status: 'sent', totalAmount: 1000, paidAmount: 0, ...extra });
const pay = (n, extra = {}) => ({ _id: oid(n + 5), paymentId: `P${n}`, customerId: 'c1', customerName: 'C1', amount: 500, status: 'completed', paymentMethod: 'cash', paymentDate: '2026-12-01', ...extra });
const issues = (r) => r.rows.map((x) => x.issue).sort();

describe('payment allocation audit (read only)', () => {
  test('an advance with open invoices is flagged for allocation; without them it is informational', () => {
    expect(issues(analyse([pay(1)], [inv(1)]))).toEqual(['ADVANCE_UNAPPLIED']);
    expect(issues(analyse([pay(1)], [inv(1, { paidAmount: 1000 })]))).toEqual(['ADVANCE_ON_ACCOUNT']);
  });
  test('fully applied payments and partial allocations', () => {
    expect(issues(analyse([pay(1, { allocations: [{ invoiceId: oid(1), amount: 500 }] })], [inv(1, { paidAmount: 500 })]))).toEqual([]);
    expect(issues(analyse([pay(1, { allocations: [{ invoiceId: oid(1), amount: 300 }] })], [inv(1, { paidAmount: 300 })]))).toEqual(['ADVANCE_UNAPPLIED']);
  });
  test('wrong customer, missing, unpayable and over-allocated links', () => {
    expect(issues(analyse([pay(1, { allocations: [{ invoiceId: oid(1), amount: 500 }] })], [inv(1, { customerId: 'c2' })]))).toContain('ALLOCATION_WRONG_CUSTOMER');
    expect(issues(analyse([pay(1, { allocations: [{ invoiceId: oid(9), amount: 500 }] })], []))).toContain('ALLOCATION_INVOICE_MISSING');
    expect(issues(analyse([pay(1, { allocations: [{ invoiceId: oid(1), amount: 500 }] })], [inv(1, { status: 'cancelled' })]))).toContain('ALLOCATION_ON_UNPAYABLE');
    expect(issues(analyse([pay(1, { allocations: [{ invoiceId: oid(1), amount: 900 }] })], [inv(1)]))).toContain('ALLOCATION_EXCEEDS_PAYMENT');
    expect(issues(analyse([pay(1, { amount: 700, allocations: [{ invoiceId: oid(1), amount: 700 }] }), pay(2, { amount: 600, allocations: [{ invoiceId: oid(1), amount: 600 }], paymentDate: '2026-12-02' })], [inv(1)]))).toContain('INVOICE_OVER_ALLOCATED');
  });
  test('legacy invoiceId-only record and duplicates; non-received payments are not counted', () => {
    expect(issues(analyse([pay(1, { invoiceId: oid(1) })], [inv(1, { paidAmount: 500 })]))).toEqual(['LEGACY_INVOICE_LINK_ONLY']);
    expect(issues(analyse([pay(1), pay(2)], [inv(1)]))).toContain('POSSIBLE_DUPLICATE');
    expect(issues(analyse([pay(1, { status: 'cancelled' }), pay(2)], [inv(1)]))).not.toContain('POSSIBLE_DUPLICATE');
  });
});

describe('invoice list outstanding', () => {
  test('is receivable less paid, whatever the stored balance says; review does not block payment', () => {
    const base = { status: 'sent', totalAmount: 1000, paidAmount: 0, balanceAmount: 0 };
    expect(withOutstanding({ ...base }).outstandingAmount).toBe(1000);
    expect(withOutstanding({ ...base, balanceAmount: undefined }).balanceAmount).toBe(1000);
    expect(withOutstanding({ ...base, paidAmount: 400, debitNoteTotal: 100, creditNoteApplied: 50 }).outstandingAmount).toBe(650);
    expect(withOutstanding({ ...base, status: 'draft' }).outstandingAmount).toBeUndefined();
    expect(withOutstanding({ ...base, approval: { status: 'pending' } }).paymentBlocked).toBeUndefined();
    expect(withOutstanding({ ...base, approval: { status: 'approved' } }).paymentBlocked).toBeUndefined();
  });
});
