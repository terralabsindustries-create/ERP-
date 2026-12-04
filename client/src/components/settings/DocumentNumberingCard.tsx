import { useEffect, useState } from "react";
import { Save } from "lucide-react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ErrorState } from "@/components/common/LoadState";
import { useLoader } from "@/hooks/useLoader";
import { useToast } from "@/hooks/use-toast";
import apiClient from "@/lib/apiClient";

/** Settings → Document numbering (backend routes/documentNumbering.js). Issued numbers never change. */
export function DocumentNumberingCard({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const cfg = useLoader((signal) => apiClient.getWithSignal<any>("/document-numbering", undefined, signal), []);
  const [form, setForm] = useState({ prefix: "INV-", reset: "monthly", padding: "4", stockItemPrefix: "STK-", receiptPrefix: "RCT-", receiptReset: "financial_year" });
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    if (cfg.data) setForm({ prefix: cfg.data.invoice.prefix, reset: cfg.data.invoice.reset, padding: String(cfg.data.invoice.padding), stockItemPrefix: cfg.data.stockItemPrefix, receiptPrefix: cfg.data.receipt?.prefix || "RCT-", receiptReset: cfg.data.receipt?.reset || "financial_year" });
  }, [cfg.data]);
  const period = form.reset === "financial_year" ? "2627" : "202611";
  const example = `${form.prefix}${period}-${"1".padStart(Number(form.padding) || 4, "0")}`;
  const save = async () => {
    setSaving(true);
    try {
      const res = await apiClient.put<{ example: { invoice: string } }>("/document-numbering", { invoice: { prefix: form.prefix, reset: form.reset, padding: Number(form.padding) }, stockItemPrefix: form.stockItemPrefix, receipt: { prefix: form.receiptPrefix, reset: form.receiptReset } });
      toast({ title: "Numbering saved", description: `Next series looks like ${res?.example?.invoice}. Issued invoices keep their numbers.` });
      cfg.reload();
    } catch (error) {
      toast({ title: "Not saved", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Document numbering</CardTitle>
        <CardDescription>How official invoice numbers and new item codes are formed. Drafts use DRAFT-numbers; an invoice gets its number when issued.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {cfg.error && !cfg.data ? <ErrorState compact error={cfg.error} what="numbering" onRetry={cfg.reload} /> : (
          <>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1"><Label htmlFor="dn-prefix">Invoice prefix</Label><Input id="dn-prefix" maxLength={8} value={form.prefix} disabled={!canEdit} onChange={(e) => setForm({ ...form, prefix: e.target.value })} /></div>
              <div className="space-y-1"><Label>Series resets</Label>
                <Select value={form.reset} onValueChange={(v) => setForm({ ...form, reset: v })} disabled={!canEdit}><SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="monthly">Every month</SelectItem><SelectItem value="financial_year">Every financial year</SelectItem></SelectContent></Select></div>
              <div className="space-y-1"><Label htmlFor="dn-pad">Digits</Label><Input id="dn-pad" type="number" min={3} max={6} value={form.padding} disabled={!canEdit} onChange={(e) => setForm({ ...form, padding: e.target.value })} /></div>
              <div className="space-y-1"><Label htmlFor="dn-sku">Item code prefix</Label><Input id="dn-sku" maxLength={8} value={form.stockItemPrefix} disabled={!canEdit} onChange={(e) => setForm({ ...form, stockItemPrefix: e.target.value })} /></div>
            </div>
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="space-y-1"><Label htmlFor="dn-rprefix">Receipt prefix</Label><Input id="dn-rprefix" maxLength={8} value={form.receiptPrefix} disabled={!canEdit} onChange={(e) => setForm({ ...form, receiptPrefix: e.target.value })} /></div>
              <div className="space-y-1"><Label>Receipt series resets</Label>
                <Select value={form.receiptReset} onValueChange={(v) => setForm({ ...form, receiptReset: v })} disabled={!canEdit}><SelectTrigger aria-label="Receipt series resets"><SelectValue /></SelectTrigger>
                  <SelectContent><SelectItem value="monthly">Every month</SelectItem><SelectItem value="financial_year">Every financial year</SelectItem></SelectContent></Select></div>
              <p className="self-end pb-2 text-xs text-muted-foreground">Receipts look like <span className="font-mono">{form.receiptPrefix}{form.receiptReset === "financial_year" ? "2627" : "202611"}-0001</span></p>
            </div>
            <p className="text-xs text-muted-foreground">Example: <span className="font-mono">{example}</span> ({example.length}/16 characters — GST allows at most 16, letters, digits, “-” and “/”).</p>
            {canEdit && <div className="flex justify-end"><Button onClick={save} disabled={saving}><Save className="h-4 w-4" />{saving ? "Saving..." : "Save numbering"}</Button></div>}
          </>
        )}
      </CardContent>
    </Card>
  );
}

/** Settings → Billing policy: default payment terms and the optional invoice round-off (off by default). */
export function BillingPolicyCard({ canEdit }: { canEdit: boolean }) {
  const { toast } = useToast();
  const cfg = useLoader((signal) => apiClient.getWithSignal<{ settings: any }>("/settings", undefined, signal), []);
  const [roundOff, setRoundOff] = useState(false);
  const [terms, setTerms] = useState("30");
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const s = cfg.data?.settings;
    if (s) { setRoundOff(s.invoiceRoundOff?.enabled === true); setTerms(String(s.defaultPaymentTermsDays ?? 30)); }
  }, [cfg.data]);
  const save = async () => {
    const s = cfg.data?.settings;
    if (!s) return;
    const days = Number(terms);
    if (!Number.isInteger(days) || days < 0 || days > 365) { toast({ title: "Payment terms must be 0 to 365 days", variant: "destructive" }); return; }
    setSaving(true);
    try {
      await apiClient.put("/settings/business", { currency: s.currency, timezone: s.timezone, dateFormat: s.dateFormat, timeFormat: s.timeFormat, invoiceRoundOff: roundOff, defaultPaymentTermsDays: days });
      toast({ title: "Billing policy saved", description: "Applies to new invoices; issued invoices are not changed." });
      cfg.reload();
    } catch (error) {
      toast({ title: "Not saved", description: error instanceof Error ? error.message : undefined, variant: "destructive" });
    } finally { setSaving(false); }
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle>Billing policy</CardTitle>
        <CardDescription>Default payment terms and optional round-off. Issued invoices are never changed.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {cfg.error && !cfg.data ? <ErrorState compact error={cfg.error} what="billing policy" onRetry={cfg.reload} /> : (
          <>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1"><Label htmlFor="bp-terms">Default payment terms (days)</Label><Input id="bp-terms" type="number" min={0} max={365} value={terms} disabled={!canEdit} onChange={(e) => setTerms(e.target.value)} /><p className="text-xs text-muted-foreground">0 = due on receipt. A customer's own terms win.</p></div>
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 h-4 w-4" checked={roundOff} disabled={!canEdit} onChange={(e) => setRoundOff(e.target.checked)} aria-label="Round invoice totals to the nearest rupee" />
                <span>Round invoice totals to the nearest rupee<span className="block text-xs text-muted-foreground">Off by default. When on, the difference (up to ±₹0.50) is shown as a separate “Round-off” line; taxable value and GST are unchanged.</span></span>
              </label>
            </div>
            {canEdit && <div className="flex justify-end"><Button onClick={save} disabled={saving || !cfg.data}><Save className="h-4 w-4" />{saving ? "Saving..." : "Save policy"}</Button></div>}
          </>
        )}
      </CardContent>
    </Card>
  );
}
