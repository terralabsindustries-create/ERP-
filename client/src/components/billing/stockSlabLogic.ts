import type { StockQuote } from "@/lib/apiClient";

/** Pure rules of automatic stock pricing (no React, no network), so they can be tested on their own. */
export interface SlabLine {
  itemName: string;
  quantity: number | string;
  autoPrice?: boolean;
  productRateId?: string;
  quoteSig?: string;
}

/** What identifies one price question; the same signature needs no new answer. */
export const quoteSignature = (stockId: string, quantity: number, customerId?: string) => `${stockId}|${quantity}|${customerId || ""}`;

/** The line fields after a person picks a stock item: armed, nothing quoted yet. */
export const armedLine = { autoPrice: true, productRateId: undefined, quoteSig: undefined } as const;
/** The line fields after a person types a rate (or a different name): not auto-priced. */
export const disarmedLine = { autoPrice: false, productRateId: undefined, quoteSig: undefined } as const;

/**
 * The line fields a quote sets: a product's rate and GST (and the link that makes
 * the server price it); a flat stock price changes nothing. Invoice and quotation
 * lines keep numbers as typed text (`text`); job lines hold numbers.
 */
export function quotePatch(quote: StockQuote, sig: string): { quoteSig: string; unitPrice?: number; gstRate?: number; productRateId?: string };
export function quotePatch(quote: StockQuote, sig: string, text: true): { quoteSig: string; unitPrice?: string; gstRate?: string; productRateId?: string };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function quotePatch(quote: StockQuote, sig: string, text = false): any {
  if (!quote.productRateId) return { quoteSig: sig };
  const n = (v: number) => (text ? String(v) : v);
  return { unitPrice: n(quote.unitPriceExclTax), gstRate: n(quote.gstRate), productRateId: quote.productRateId, quoteSig: sig };
}
