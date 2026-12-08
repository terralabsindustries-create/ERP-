import { gstTotals, isAreaUnit, parseGstRate, priceLine, type AreaUnit } from "@/lib/billing";

/** How a line is priced: per unit (pieces, boxes…) or by area from its length and width. */
export type PricingMode = "unit" | AreaUnit;

/**
 * One invoice or quotation line while it is being edited. Numbers are kept as
 * the text typed, so a field can be cleared; lineInput() turns them into the
 * numbers the API takes.
 */
export interface LineDraft {
  key: number;
  itemName: string;
  /** The line's note: material, finish, instructions. */
  description: string;
  /** Filled from the stock item when one is picked; editable. */
  hsnCode: string;
  pricing: PricingMode;
  quantity: string;
  /** The unit counted for per-unit lines; the area unit (sqft/sqm) for area lines. */
  unit: string;
  unitPrice: string;
  length: string;
  width: string;
  /** GST % on the line; "0" for an item that carries none. */
  gstRate: string;
  /**
   * For sq ft lines: the length and width above are typed in inches ("in") and
   * sent in feet; the bill shows inches and sq in. Feet when absent.
   */
  dimensionUnit?: "ft" | "in";
  /** Stock item picked for this line: its rate follows the quantity (billing/stockSlabRates.ts). */
  autoPrice?: boolean;
  /** Set when the rate came from a product's slabs; sent with the line so the server prices it. */
  productRateId?: string;
  quoteSig?: string;
}

export const DEFAULT_GST_RATE = "18";

const text = (n: unknown) => (n === undefined || n === null || n === "" || Number(n) === 0 ? "" : String(n));

export const newLineDraft = (key: number, patch: Partial<LineDraft> = {}): LineDraft => ({
  key,
  itemName: "",
  description: "",
  hsnCode: "",
  pricing: "unit",
  quantity: "1",
  unit: "pieces",
  unitPrice: "",
  length: "",
  width: "",
  // Starts at the standard 18% so the field is filled in, not blank; it is
  // replaced by the item's or HSN code's own rate when one is picked, and the
  // user can change it (0 for no GST).
  gstRate: DEFAULT_GST_RATE,
  ...patch
});

const rateText = (rate: unknown) => (rate === undefined || rate === null || rate === "" ? "" : String(rate));

/** A saved line (either document) back into the editor. */
export function lineDraftFrom(
  key: number,
  line: { itemName?: string; description?: string; hsnCode?: string; quantity?: number; unit?: string; unitPrice?: number; length?: number; width?: number; itemType?: string; gstRate?: number; dimensionUnit?: string }
): LineDraft {
  // Older area lines from job tickets can say "pieces"; they were priced per sq ft.
  const unit = line.itemType === "Square Feet" && !isAreaUnit(line.unit) ? "sqft" : line.unit || "pieces";
  const hasSize = (line.length || 0) > 0 && (line.width || 0) > 0;
  return {
    key,
    itemName: line.itemName || "",
    description: line.description || "",
    hsnCode: line.hsnCode || "",
    pricing: isAreaUnit(unit) && hasSize ? unit : "unit",
    quantity: line.quantity === undefined ? "1" : String(line.quantity),
    unit,
    unitPrice: line.unitPrice === undefined ? "" : String(line.unitPrice),
    ...(unit === "sqft" && line.dimensionUnit === "in"
      ? { dimensionUnit: "in" as const, length: text(inches(line.length)), width: text(inches(line.width)) }
      : { length: text(line.length), width: text(line.width) }),
    gstRate: rateText(line.gstRate)
  };
}

const inches = (feet?: number) => (feet ? Math.round(feet * 12 * 10000) / 10000 : feet);
const feet = (typed: string) => (Number(typed) || 0) / 12;

/**
 * How many pieces a job ticket's area item is (2 flex prints of 6 ft × 4 ft).
 * The quantity is the number of pieces; blank or 0 is 1.
 *
 * Job tickets saved before the form had a pieces field priced an area item
 * as one piece and could keep a stale quantity from before the unit was
 * switched. Such an item's stored area is one piece (length × width), not
 * length × width × quantity — it is read as the 1 piece it was priced as.
 */
export function jobItemPieces(item: { quantity?: number | string; length?: number; width?: number; totalSquareFeet?: number }): number {
  const pieces = Number(item.quantity) > 0 ? Number(item.quantity) : 1;
  const perPiece = (Number(item.length) || 0) * (Number(item.width) || 0);
  const stored = Number(item.totalSquareFeet) || 0;
  const near = (a: number, b: number) => Math.abs(a - b) < 0.005;
  if (pieces !== 1 && perPiece > 0 && stored > 0 && near(stored, perPiece) && !near(stored, perPiece * pieces)) return 1;
  return pieces;
}

/**
 * A job ticket item as an invoice or quotation line. Its price is before tax
 * and its GST rate comes with it, so the document adds the tax once and
 * arrives at the job ticket's total. An area item keeps its number of pieces:
 * length × width × pieces.
 */
export function lineDraftFromJobItem(
  key: number,
  item: Parameters<typeof lineDraftFrom>[1] & { totalSquareFeet?: number }
): LineDraft {
  const draft = lineDraftFrom(key, item);
  return draft.pricing !== "unit" ? { ...draft, quantity: String(jobItemPieces(item)) } : draft;
}

/** The pricing fields as the API takes them. Dimensions are only sent for area lines. */
export function lineInput(l: LineDraft) {
  const area = l.pricing !== "unit";
  const inInches = area && l.pricing === "sqft" && l.dimensionUnit === "in";
  return {
    quantity: Number(l.quantity) || 0,
    unit: area ? l.pricing : l.unit,
    unitPrice: Number(l.unitPrice) || 0,
    length: area ? (inInches ? feet(l.length) : Number(l.length) || 0) : 0,
    width: area ? (inInches ? feet(l.width) : Number(l.width) || 0) : 0,
    gstRate: Number(l.gstRate) || 0,
    ...(inInches ? { dimensionUnit: "in" as const } : {})
  };
}

/** Switch a sq ft line between feet and inches, converting what was typed. */
export function withDimensionUnit(l: LineDraft, unit: "ft" | "in"): LineDraft {
  if ((l.dimensionUnit || "ft") === unit) return l;
  const convert = (v: string) => (v === "" || !Number(v) ? v : String(Math.round(Number(v) * (unit === "in" ? 12 : 1 / 12) * 10000) / 10000));
  return { ...l, dimensionUnit: unit, length: convert(l.length), width: convert(l.width) };
}

/** The line's amount before GST. */
export const lineAmount = (l: LineDraft) => priceLine(lineInput(l)).amount;

/**
 * A document's totals with GST, as the server will store them: taxable amount
 * = lines + design charge − discount, GST at each part's rate, total with GST.
 */
export const draftTotals = (
  lines: LineDraft[],
  designCharge: { amount: string | number; gstRate: string | number },
  discount: string | number = 0,
  isInterState = false
) =>
  gstTotals(
    lines.map((l) => ({ amount: lineAmount(l), gstRate: Number(l.gstRate) || 0 })),
    { amount: Number(designCharge.amount) || 0, gstRate: Number(designCharge.gstRate) || 0 },
    Number(discount) || 0,
    isInterState
  );

/** What is wrong with a GST % as typed, or "". `what` names it: "Line 2", "The design charge". */
export function gstRateProblem(rate: string, what: string): string {
  if (rate.trim() === "") return `${what}: enter the GST % (0 if it carries no GST).`;
  if (parseGstRate(rate) === null) return `${what}: the GST % must be from 0 to 100.`;
  return "";
}

/** HSN codes are 4 to 8 digits (backend utils/billing.js HSN_PATTERN). */
export const HSN_PATTERN = /^\d{4,8}$/;

/** What is wrong with a line, or "" when it can be saved. */
export function lineProblem(l: LineDraft, n: number): string {
  if (!l.itemName.trim()) return `Line ${n}: enter the item name.`;
  if (!(Number(l.quantity) > 0)) return `Line ${n}: the quantity must be more than 0.`;
  if (l.unitPrice === "") return `Line ${n}: enter the rate.`;
  if (!(Number(l.unitPrice) > 0)) return `Line ${n}: the rate must be more than 0.`;
  if (l.pricing !== "unit" && !(Number(l.length) > 0 && Number(l.width) > 0)) return `Line ${n}: enter the length and width.`;
  if (l.hsnCode.trim() && !HSN_PATTERN.test(l.hsnCode.trim())) return `Line ${n}: an HSN code is 4 to 8 digits.`;
  return gstRateProblem(l.gstRate, `Line ${n}`);
}

/** Changing how a line is priced keeps the rate and quantity and sets the unit to match. */
export function withPricing(l: LineDraft, pricing: PricingMode): LineDraft {
  if (pricing === "unit") return { ...l, pricing, unit: isAreaUnit(l.unit) ? "pieces" : l.unit };
  return { ...l, pricing, unit: pricing };
}
