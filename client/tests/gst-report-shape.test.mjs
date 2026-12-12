/**
 * The GST Returns screen must survive an older / cached report shape.
 * Run from client/: `node --test tests/gst-report-shape.test.mjs`.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { normalizeGstReport } from "../src/lib/gstReport.ts";

test("an older report (no invoices / sections / gstinReview / extra reconciliation) gets safe lists", () => {
  const r = normalizeGstReport({ gstr1: { b2b: [{ x: 1 }] }, registers: { sales: [] }, warnings: [], reconciliation: { balanced: true }, gstr3b: {} });
  for (const k of ["sections", "invoices", "gstinReview", "gstinReviewNotes", "b2cl", "b2cs", "cdnr", "cdnur", "hsnB2B", "hsnB2C", "docs"]) assert.deepEqual(r.gstr1[k], []);
  assert.deepEqual(r.gstr1.b2b, [{ x: 1 }]);
  assert.doesNotThrow(() => r.gstr1.invoices.filter(Boolean).map(Boolean));
  assert.deepEqual(r.registers.purchases, []);
  assert.equal(r.reconciliation.gstr1NetOfNotes, undefined); // hides the classification summary
  assert.equal(r.gstr3b.outwardTaxable.taxable, 0);
});

test("a nearly empty payload does not throw and keeps the reconciliation flag", () => {
  const r = normalizeGstReport({});
  assert.deepEqual(r.warnings, []);
  assert.equal(r.reconciliation.balanced, true);
  assert.equal(normalizeGstReport(undefined), undefined);
});

test("a current report passes through unchanged", () => {
  const raw = { gstr1: { invoices: [{ invoiceNumber: 'A', section: 'b2b' }], sections: [{ key: 'b2b' }], gstinReview: [] }, registers: { sales: [], purchases: [], notes: [] }, warnings: [{ code: 'X' }], reconciliation: { balanced: false, gstr1NetOfNotes: { taxable: 5 }, gstr3bOutward: { taxable: 5 }, hsnNet: { taxable: 5 } }, gstr3b: { outwardTaxable: { taxable: 5, igst: 1, cgst: 2, sgst: 3 } }, disclaimer: 'd' };
  const r = normalizeGstReport(raw);
  assert.deepEqual(r.gstr1.invoices, raw.gstr1.invoices);
  assert.equal(r.reconciliation.balanced, false);
  assert.equal(r.reconciliation.gstr1NetOfNotes.taxable, 5);
  assert.equal(r.gstr3b.outwardTaxable.sgst, 3);
});
