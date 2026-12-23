import { ArrowRight } from "lucide-react";
import { Badge } from "@/components/ui/badge";

/** What the assistant API sends back to draw: figures and tables taken from the database. */
export type AIBlock =
  | { type: "stats"; title: string; href?: string; items: { label: string; value: string; note?: string }[] }
  | {
      type: "table"; title: string; href?: string; total?: number;
      columns: { key: string; label: string; format?: "money" | "badge" }[];
      rows: Record<string, string | number>[];
    };

const money = (v: unknown) => `₹${Number(v || 0).toLocaleString("en-IN")}`;

export function AIBlocks({ blocks, onOpen }: { blocks: AIBlock[]; onOpen: (href: string) => void }) {
  return (
    <div className="flex w-full flex-col gap-3 text-left">
      {blocks.map((b, i) => (
        <section key={i} className="overflow-hidden rounded-xl border border-border bg-card">
          <header className="flex items-center justify-between gap-2 border-b border-border px-4 py-2.5">
            <h2 className="text-sm font-semibold text-foreground">{b.title}</h2>
            {b.href && (
              <button type="button" onClick={() => onOpen(b.href!)} className="flex items-center gap-1 text-xs font-medium text-primary hover:underline">
                Open page <ArrowRight className="h-3 w-3" />
              </button>
            )}
          </header>
          {b.type === "stats" ? (
            <dl className="grid grid-cols-2 gap-px bg-border sm:grid-cols-3">
              {b.items.map((it) => (
                <div key={it.label} className="bg-card px-4 py-3">
                  <dt className="text-xs text-muted-foreground">{it.label}</dt>
                  <dd className="text-lg font-semibold tabular-nums text-foreground">{it.value}</dd>
                  {it.note && <dd className="text-xs text-muted-foreground">{it.note}</dd>}
                </div>
              ))}
            </dl>
          ) : b.rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">Nothing found.</p>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-xs text-muted-foreground">
                      {b.columns.map((c) => (
                        <th key={c.key} className={`px-4 py-2 font-medium ${c.format === "money" ? "text-right" : ""}`}>{c.label}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {b.rows.map((r, ri) => (
                      <tr key={ri} className="border-t border-border">
                        {b.columns.map((c) => (
                          <td key={c.key} className={`whitespace-nowrap px-4 py-2 ${c.format === "money" ? "text-right tabular-nums" : ""}`}>
                            {c.format === "money" ? money(r[c.key]) : c.format === "badge" && r[c.key] ? <Badge variant="outline" className="capitalize">{String(r[c.key])}</Badge> : (r[c.key] ?? "")}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {b.total !== undefined && b.total > b.rows.length && (
                <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">Showing {b.rows.length} of {b.total}.</p>
              )}
            </>
          )}
        </section>
      ))}
    </div>
  );
}
