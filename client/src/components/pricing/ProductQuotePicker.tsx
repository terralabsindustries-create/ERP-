import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import apiClient from "@/lib/apiClient";
import { formatINR } from "@/lib/format";

/*
  Prices from the product master (the one pricing source, /product-rates/quote):
  pick a product, and the price for the quantity (customer pricing, slabs,
  area, minimums, GST) is worked out by the server. Used by Counter Jobs and
  the Estimator; quotations, orders and invoices call the same engine.
*/
export interface ProductQuote {
  productId: string;
  productName: string;
  source: string;
  taxable: number;
  gst: number;
  total: number;
  unitPriceExclTax: number;
  gstRate: number;
  hsnCode?: string;
  adjustments?: { message: string }[];
}
interface Hit { _id: string; productName: string; materialType: string; productCode?: string; unit: string }

const SOURCE: Record<string, string> = {
  manual_override: "Manual price override", customer_rate: "Customer-specific rate", customer_category_rate: "Customer-category rate",
  sales_type_rate: "Sales-type rate", standard_rate: "Standard rate", quotation: "Quoted rate"
};

export function ProductQuotePicker({ quantity, customerId, length, width, dimUnit, onQuote, idPrefix = "pq" }: {
  quantity: number; customerId?: string; length?: number; width?: number; dimUnit?: "ft" | "in"; onQuote: (q: ProductQuote | null) => void; idPrefix?: string;
}) {
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[]>([]);
  const [picked, setPicked] = useState<Hit | null>(null);
  const [quote, setQuote] = useState<ProductQuote | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);

  useEffect(() => {
    if (picked || query.trim().length < 1) { setHits([]); return; }
    const t = setTimeout(() => { apiClient.listProductRates({ search: query.trim(), active: "true", limit: 8 }).then((r) => setHits(r.products || [])).catch(() => setHits([])); }, 200);
    return () => clearTimeout(t);
  }, [query, picked]);

  useEffect(() => {
    if (!picked) { setQuote(null); setError(null); onQuote(null); return; }
    const id = ++seq.current;
    const t = setTimeout(async () => {
      try {
        const q = await apiClient.post<ProductQuote>("/product-rates/quote", { productId: picked._id, customerId: customerId || undefined, quantity, length, width, dimUnit });
        if (id !== seq.current) return;
        setQuote(q); setError(null); onQuote(q);
      } catch (e) {
        if (id !== seq.current) return;
        setQuote(null); onQuote(null); setError(e instanceof Error ? e.message : "Could not price this product");
      }
    }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked, quantity, customerId, length, width, dimUnit]);

  return (
    <div className="space-y-1.5">
      <Label htmlFor={`${idPrefix}-search`}>Price from product master (optional)</Label>
      <div className="relative">
        <Input id={`${idPrefix}-search`} autoComplete="off" placeholder="Search a product…" value={picked ? picked.productName : query}
          onChange={(e) => { setPicked(null); setQuery(e.target.value); }} />
        {hits.length > 0 && (
          <ul role="listbox" aria-label="Products" className="absolute z-50 mt-1 max-h-56 w-full overflow-auto rounded-md border bg-popover shadow-md">
            {hits.map((h) => (
              <li key={h._id} role="option" aria-selected={false} className="cursor-pointer px-3 py-2 text-sm hover:bg-accent" onMouseDown={(e) => { e.preventDefault(); setPicked(h); setHits([]); }}>
                <div className="font-medium">{h.productName}</div>
                <div className="text-xs text-muted-foreground">{h.materialType}{h.productCode ? ` · ${h.productCode}` : ""} · {h.unit}</div>
              </li>
            ))}
          </ul>
        )}
      </div>
      {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      {quote && (
        <p className="text-xs text-muted-foreground" role="status">
          {SOURCE[quote.source] || quote.source}: {formatINR(quote.taxable)} + GST {quote.gstRate}% {formatINR(quote.gst)} = <strong>{formatINR(quote.total)}</strong>
          {quote.adjustments?.length ? ` · ${quote.adjustments.map((a) => a.message).join("; ")}` : ""}
        </p>
      )}
    </div>
  );
}
