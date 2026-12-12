/*
  The GST report as the screen reads it. The frontend and backend deploy
  separately, and a browser that revalidates with an ETag (HTTP 304) is handed
  its cached copy — so the report can be an older shape without the newer
  fields (gstr1.invoices, gstr1.sections, gstr1.gstinReview,
  reconciliation.gstr1NetOfNotes …). Every list the screen maps or filters, and
  every block it reads a number from, gets a safe default here.
*/
/* eslint-disable @typescript-eslint/no-explicit-any */
const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
const tax = (v: any) => ({ taxable: Number(v?.taxable) || 0, igst: Number(v?.igst) || 0, cgst: Number(v?.cgst) || 0, sgst: Number(v?.sgst) || 0 });

const GSTR1_LISTS = ["sections", "invoices", "gstinReview", "gstinReviewNotes", "b2b", "b2cl", "b2cs", "cdnr", "cdnur", "hsnB2B", "hsnB2C", "docs"] as const;
const REGISTERS = ["sales", "purchases", "notes"] as const;

export function normalizeGstReport(raw: any): any {
  if (!raw || typeof raw !== "object") return raw;
  const gstr1: Record<string, any> = { ...(raw.gstr1 || {}) };
  for (const k of GSTR1_LISTS) gstr1[k] = list(gstr1[k]);
  const registers: Record<string, any> = { ...(raw.registers || {}) };
  for (const k of REGISTERS) registers[k] = list(registers[k]);
  const g3 = raw.gstr3b || {};
  const rec = raw.reconciliation || {};
  return {
    ...raw,
    gstr1,
    registers,
    warnings: list(raw.warnings),
    gstr3b: {
      ...g3,
      outwardTaxable: tax(g3.outwardTaxable),
      nilExempt: { taxable: Number(g3.nilExempt?.taxable) || 0 },
      eligibleItc: tax(g3.eligibleItc),
      netPayable: tax(g3.netPayable),
    },
    reconciliation: {
      ...rec,
      balanced: rec.balanced !== false,
      // Only present when the backend sends them; the classification summary is hidden otherwise.
      gstr1NetOfNotes: rec.gstr1NetOfNotes && tax(rec.gstr1NetOfNotes),
      gstr3bOutward: rec.gstr3bOutward && tax(rec.gstr3bOutward),
      hsnNet: rec.hsnNet && tax(rec.hsnNet),
    },
    disclaimer: raw.disclaimer || "",
  };
}
