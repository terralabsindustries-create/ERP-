import { useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import apiClient from "@/lib/apiClient";

/*
  Item box for a line: suggests what this customer was billed before, then
  Pricing Master items and Paper & Stock. Picking one fills the HSN/SAC, price,
  GST % and unit (and the quantity last billed). Free text still works for a
  one-off description. The server re-checks every field on save.
*/
export interface ItemSuggestion {
  source: string;
  sourceLabel: string;
  name: string;
  hsnCode: string;
  unitPrice: number | "";
  gstRate: number;
  unit: string;
  quantity?: number;
}

export function hsnWarning(hsn: string): string | null {
  const code = hsn.trim();
  if (!code) return "HSN/SAC is blank";
  if (!/^\d{4,8}$/.test(code)) return "HSN/SAC should be 4 to 8 digits";
  return null;
}

interface Props {
  value: string;
  customerId?: string;
  className?: string;
  onText: (text: string) => void;
  onPick: (s: ItemSuggestion) => void;
}

export function LineItemSearch({ value, customerId, className, onText, onPick }: Props) {
  const [items, setItems] = useState<ItemSuggestion[]>([]);
  const [open, setOpen] = useState(false);
  const seq = useRef(0);

  useEffect(() => {
    if (!open) return;
    const mine = ++seq.current;
    const timer = setTimeout(async () => {
      try {
        const res = await apiClient.get<{ items: ItemSuggestion[] }>("/recurring-invoices/item-suggestions", { q: value, customerId });
        if (mine === seq.current) setItems(res?.items || []);
      } catch {
        if (mine === seq.current) setItems([]);
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [value, customerId, open]);

  return (
    <div className={`relative ${className || ""}`}>
      <Input
        aria-label="Item"
        placeholder="Item — type to search"
        value={value}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onChange={(e) => { onText(e.target.value); setOpen(true); }}
      />
      {open && items.length > 0 && (
        <ul role="listbox" aria-label="Item suggestions" className="absolute z-50 mt-1 max-h-64 w-[28rem] max-w-[90vw] overflow-auto rounded-md border bg-popover text-popover-foreground shadow-md">
          {items.map((s) => (
            <li key={`${s.source}-${s.name}`} role="option" aria-selected={false} className="cursor-pointer px-3 py-2 text-sm hover:bg-accent" onMouseDown={(e) => { e.preventDefault(); onPick(s); setOpen(false); }}>
              <div className="font-medium">{s.name}</div>
              <div className="text-xs text-muted-foreground">
                {s.sourceLabel} · HSN/SAC {s.hsnCode || "—"} · ₹{s.unitPrice === "" ? "—" : s.unitPrice} · GST {s.gstRate}%{s.quantity ? ` · last qty ${s.quantity}` : ""}
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
