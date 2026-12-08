import { useEffect, useRef } from "react";
import apiClient, { type StockQuote } from "@/lib/apiClient";
import { stockItemNamed, type StockItem } from "./stock";

/**
 * Quantity-based selling rates for stock items (paper, board, stickers…).
 *
 * A line is "armed" (`autoPrice`) when a person picked a stock item for it; from
 * then on, each time its quantity changes the server is asked for the rate at
 * that quantity (POST /inventory/quote: the linked product's slabs, customer
 * rules first, else the stock item's selling price). Lines loaded from a job,
 * quotation or invoice are never armed, so a saved or agreed rate is not touched,
 * and typing a rate by hand disarms the line. A rate that came from a product
 * is sent back with the line as `productRateId`, which makes the server price it.
 */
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

const stockIdOf = (s: StockItem) => (s._id || s.id || "") as string;

export interface StockSlabOptions<L extends SlabLine> {
  lines: L[];
  stockItems: StockItem[];
  customerId?: string;
  /** The server's answer for line `index`: set the line's rate (when `quote.productRateId`) and remember `sig`. */
  onQuote: (index: number, quote: StockQuote, sig: string) => void;
  onError?: (index: number, message: string) => void;
}

export function useStockSlabRates<L extends SlabLine>({ lines, stockItems, customerId, onQuote, onError }: StockSlabOptions<L>) {
  const latest = useRef({ lines, stockItems, customerId, onQuote, onError });
  latest.current = { lines, stockItems, customerId, onQuote, onError };

  // What has to be asked: one entry per armed line whose quantity / item / customer changed.
  const wanted = lines
    .map((l, i) => {
      const stock = l.autoPrice ? stockItemNamed(stockItems, l.itemName) : undefined;
      const qty = Number(l.quantity);
      if (!stock || !(qty > 0)) return null;
      const sig = quoteSignature(stockIdOf(stock), qty, customerId);
      return sig === l.quoteSig ? null : `${i}:${sig}`;
    })
    .filter(Boolean)
    .join(";");

  useEffect(() => {
    if (!wanted) return undefined;
    let cancelled = false;
    const timer = setTimeout(async () => {
      for (const entry of wanted.split(";")) {
        const index = Number(entry.slice(0, entry.indexOf(":")));
        const sig = entry.slice(entry.indexOf(":") + 1);
        const { stockItems: items, customerId: cust } = latest.current;
        const line = latest.current.lines[index];
        const stock = line && stockItemNamed(items, line.itemName);
        if (!stock) continue;
        try {
          const quote = await apiClient.quoteStockItem(stockIdOf(stock), Number(line.quantity), cust);
          const now = latest.current.lines[index];
          // The line moved on while the answer was on its way: that answer is stale.
          if (cancelled || !now || quoteSignature(stockIdOf(stock), Number(now.quantity), cust) !== sig || !now.autoPrice) continue;
          latest.current.onQuote(index, quote, sig);
        } catch (error) {
          if (!cancelled) latest.current.onError?.(index, error instanceof Error ? error.message : "Could not get the rate");
        }
      }
    }, 350);
    return () => { cancelled = true; clearTimeout(timer); };
  }, [wanted]);
}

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
