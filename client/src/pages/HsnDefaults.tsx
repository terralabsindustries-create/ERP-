import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { ConfirmDialog, DataCard, DataTable, StatusPill, type Column } from "@/components/data";
import { ErrorState } from "@/components/common/LoadState";
import { EmptyState } from "@/components/common/EmptyState";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { useLoader } from "@/hooks/useLoader";
import apiClient from "@/lib/apiClient";

/*
  HSN/SAC defaults by product category (backend: /api/hsn-defaults).
  A document line takes its code from, in order: the quotation it came from,
  the product's own HSN/SAC (set on the product), then the default here for the
  product's category. A category with no default leaves the line blank and the
  order warns — no code is ever applied to everything.
*/
interface Row { _id: string; category: string; kind: "hsn" | "sac"; code: string; note?: string }

const validate = (kind: "hsn" | "sac", code: string): string | null => {
  const c = code.trim();
  if (!c) return "Enter the code.";
  if (!/^\d+$/.test(c)) return "Use digits only.";
  if (kind === "sac") return /^\d{6}$/.test(c) ? null : "A SAC (services) code is 6 digits.";
  return /^\d{4,8}$/.test(c) ? null : "An HSN (goods) code is 4 to 8 digits.";
};

export default function HsnDefaults() {
  const { hasPermission } = useAuth();
  const { toast } = useToast();
  const canEdit = hasPermission("HSN Codes: Create & Edit");
  const canDelete = hasPermission("HSN Codes: Delete");
  const defaults = useLoader((s) => apiClient.getWithSignal<{ defaults: Row[] }>("/hsn-defaults", undefined, s), []);
  const products = useLoader((s) => apiClient.getWithSignal<{ products: any[] }>("/product-rates", { limit: 100, status: "active" }, s), [], { refreshOnChange: false });
  const [editing, setEditing] = useState<{ row?: Row } | null>(null);
  const [form, setForm] = useState({ category: "", kind: "hsn" as "hsn" | "sac", code: "", note: "" });
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState<Row | null>(null);

  const rows = defaults.data?.defaults || [];
  const covered = useMemo(() => new Set(rows.map((r) => r.category.trim().toLowerCase().replace(/\s+/g, " "))), [rows]);
  const missing = (products.data?.products || []).filter((p) => !p.hsnCode);
  const uncovered = missing.filter((p) => !covered.has(String(p.materialType || "").trim().toLowerCase().replace(/\s+/g, " ")));
  const categories = useMemo(() => [...new Set((products.data?.products || []).map((p) => String(p.materialType || "")).filter(Boolean))].sort(), [products.data]);

  const open = (row?: Row) => {
    setForm(row ? { category: row.category, kind: row.kind, code: row.code, note: row.note || "" } : { category: "", kind: "hsn", code: "", note: "" });
    setErrors({});
    setEditing({ row });
  };

  const save = async () => {
    const e: Record<string, string> = {};
    if (!form.category.trim()) e.category = "Choose or type the product category.";
    const c = validate(form.kind, form.code);
    if (c) e.code = c;
    setErrors(e);
    if (Object.keys(e).length) { document.getElementById(e.category ? "hsnd-category" : "hsnd-code")?.focus(); return; }
    setSaving(true);
    try {
      await apiClient.put(`/hsn-defaults/${encodeURIComponent(form.category.trim())}`, { code: form.code.trim(), kind: form.kind, note: form.note.trim() || undefined });
      toast({ title: "Default saved", description: `${form.category.trim()} → ${form.code.trim()}` });
      setEditing(null);
      defaults.reload();
    } catch (err: any) {
      const field = err?.fieldErrors?.[0];
      if (field?.path) setErrors({ [field.path === "code" ? "code" : "category"]: field.msg });
      else toast({ title: "Not saved", description: err?.message, variant: "destructive" });
    } finally { setSaving(false); }
  };

  const remove = async () => {
    if (!deleting) return;
    try {
      await apiClient.delete(`/hsn-defaults/${encodeURIComponent(deleting.category)}`);
      toast({ title: "Default removed", description: "Existing orders and invoices keep the codes they were made with." });
      setDeleting(null);
      defaults.reload();
    } catch (err: any) { toast({ title: "Not removed", description: err?.message, variant: "destructive" }); }
  };

  const columns: Column<Row>[] = [
    { id: "category", header: "Product category", cell: (r) => <span className="font-medium">{r.category}</span>, sortValue: (r) => r.category.toLowerCase() },
    { id: "kind", header: "Type", cell: (r) => <StatusPill tone={r.kind === "sac" ? "info" : "neutral"}>{r.kind === "sac" ? "SAC (service)" : "HSN (goods)"}</StatusPill> },
    { id: "code", header: "Code", cell: (r) => <span className="font-mono">{r.code}</span> },
    { id: "note", header: "Note", cell: (r) => <span className="text-muted-foreground">{r.note || "—"}</span>, hideBelow: "md" },
  ];

  return (
    <PageShell>
      <PageHeader
        title="HSN/SAC defaults"
        description="The tax classification a product category gets when the product itself has none. Order of precedence: the code on the quotation, then the product's own HSN/SAC, then the category default below."
        actions={canEdit && <Button onClick={() => open()}><Plus className="h-4 w-4" /> Add default</Button>}
      />
      <div className="rounded-md border bg-muted/40 px-4 py-3 text-sm" role="note">
        No code is applied to categories without a default — a line with no code is flagged on the order so you choose one on purpose. Do not use 4911 for everything: it covers printed matter such as cards, brochures and calendars, while printing as a service (job work) has a SAC (6 digits). Existing quotations, orders and invoices keep the code they were made with when a default changes.
      </div>
      <DataCard>
        {defaults.error && !defaults.data ? (
          <ErrorState error={defaults.error} onRetry={defaults.reload} />
        ) : defaults.data && rows.length === 0 ? (
          <EmptyState title="No category defaults yet" description="Add one for each product category that should get a code automatically." />
        ) : (
          <DataTable
            columns={columns}
            rows={rows}
            rowKey={(r) => r._id}
            loading={!defaults.data}
            actionsLabel={(r) => `Actions for ${r.category}`}
            actions={(r) => [
              { label: "Edit", icon: Pencil, onClick: () => open(r), hidden: !canEdit },
              { label: "Remove", icon: Trash2, destructive: true, onClick: () => setDeleting(r), hidden: !canDelete }
            ]}
          />
        )}
      </DataCard>

      <DataCard>
        <div className="space-y-2 p-4">
          <h2 className="text-base font-semibold">Products without an HSN/SAC</h2>
          <p className="text-sm text-muted-foreground">
            Set a product's own code on its Product Rates page. {products.data ? `${missing.length} active product${missing.length === 1 ? "" : "s"} have none; ${uncovered.length} of them are not covered by a category default either and will be flagged on orders.` : ""}
          </p>
          {products.error && !products.data && <p className="text-sm text-destructive" role="alert">Products could not be loaded. You may not have access to Product Rates.</p>}
          {products.data && missing.length === 0 && <p className="text-sm text-muted-foreground">Every active product has its own code.</p>}
          <ul className="divide-y rounded-md border" aria-label="Products without HSN">
            {missing.map((p) => (
              <li key={p._id} className="flex items-center justify-between gap-3 px-3 py-2 text-sm">
                <span><span className="font-medium">{p.productName}</span> <span className="text-muted-foreground">· {p.materialType || "no category"}</span></span>
                <span className="flex items-center gap-3">
                  {covered.has(String(p.materialType || "").trim().toLowerCase().replace(/\s+/g, " ")) ? <StatusPill tone="success">Category default applies</StatusPill> : <StatusPill tone="warning">No code</StatusPill>}
                  <Link className="text-primary underline underline-offset-2" to={`/product-rates?search=${encodeURIComponent(p.productName)}`}>Open product</Link>
                </span>
              </li>
            ))}
          </ul>
        </div>
      </DataCard>

      <Dialog open={!!editing} onOpenChange={(o) => !o && !saving && setEditing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{editing?.row ? `Edit default for ${editing.row.category}` : "Add category default"}</DialogTitle>
            <DialogDescription>Goods take an HSN (4–8 digits); services take a SAC (6 digits).</DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1">
              <Label htmlFor="hsnd-category">Product category *</Label>
              <Input id="hsnd-category" list="hsnd-categories" value={form.category} disabled={!!editing?.row} onChange={(e) => { setForm({ ...form, category: e.target.value }); setErrors((x) => ({ ...x, category: "" })); }} aria-invalid={!!errors.category} />
              <datalist id="hsnd-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
              {errors.category && <p className="text-xs text-destructive" role="alert">{errors.category}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="hsnd-kind">Type</Label>
              <select id="hsnd-kind" className="flex h-10 w-full rounded-md border border-input bg-background px-3 text-sm" value={form.kind} onChange={(e) => { setForm({ ...form, kind: e.target.value as "hsn" | "sac" }); setErrors((x) => ({ ...x, code: "" })); }}>
                <option value="hsn">HSN — goods (printed products)</option>
                <option value="sac">SAC — services (job work, design)</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="hsnd-code">{form.kind === "sac" ? "SAC code *" : "HSN code *"}</Label>
              <Input id="hsnd-code" inputMode="numeric" value={form.code} onChange={(e) => { setForm({ ...form, code: e.target.value.replace(/\D/g, "").slice(0, 8) }); setErrors((x) => ({ ...x, code: "" })); }} aria-invalid={!!errors.code} />
              {errors.code && <p className="text-xs text-destructive" role="alert">{errors.code}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="hsnd-note">Note</Label>
              <Input id="hsnd-note" value={form.note} maxLength={200} onChange={(e) => setForm({ ...form, note: e.target.value })} />
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditing(null)} disabled={saving}>Cancel</Button>
            <Button onClick={save} disabled={saving}>{saving ? "Saving…" : "Save default"}</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      <ConfirmDialog open={!!deleting} onOpenChange={(o) => !o && setDeleting(null)} title={`Remove the default for ${deleting?.category}?`} description="Products in that category with no code of their own will be flagged on new orders. Existing documents are not changed." onConfirm={remove} />
    </PageShell>
  );
}
