import { useMemo, useState } from "react";
import { History } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { Panel } from "@/components/common/Panel";
import { ErrorState } from "@/components/common/LoadState";
import { useLoader } from "@/hooks/useLoader";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import apiClient from "@/lib/apiClient";
import { gstinError, normalizeGstin } from "@/lib/gstin";
import { GST_STATES, stateFromGstin } from "@/lib/gstStates";
import { fmtDateTime } from "@/lib/format";

/*
  GSTIN audit (backend GET /customers/gstin-audit, read-only). Each flagged
  customer can be corrected here with a mandatory reason; corrections are audited
  and shown as history. Issued invoices keep the GSTIN and state they were issued with.
*/
interface Finding { customerId: string; name: string; gstNumber: string; state: string | null; code: "GSTIN_INVALID" | "GSTIN_STATE_MISMATCH" | "STATE_UNKNOWN"; message: string }
interface HistoryRow { at: string; by: string; before?: { gstNumber?: string; state?: string }; after?: { gstNumber?: string; state?: string } }
const LABEL: Record<Finding["code"], string> = { GSTIN_INVALID: "Invalid GSTIN", GSTIN_STATE_MISMATCH: "State mismatch", STATE_UNKNOWN: "Unknown state" };

function CorrectionRow({ f, canEdit, onDone }: { f: Finding; canEdit: boolean; onDone: () => void }) {
  const { toast } = useToast();
  const [gstin, setGstin] = useState(f.gstNumber || "");
  const [state, setState] = useState(f.state && GST_STATES.some((s) => s.name === f.state) ? f.state : "");
  const [reason, setReason] = useState("");
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [history, setHistory] = useState<HistoryRow[] | null>(null);
  const warn = (() => { const g = stateFromGstin(gstin); return g && state && g !== state ? `The GSTIN is registered in ${g} but the state is ${state}.` : null; })();

  const save = async () => {
    const e: Record<string, string> = {};
    const g = gstinError(gstin);
    if (g) e.gstNumber = g;
    if (!gstin.trim() && !state) e.gstNumber = "Enter the corrected GSTIN or choose the state";
    if (reason.trim().length < 5) e.reason = "Say why it is being corrected (at least 5 characters)";
    setErrors(e);
    if (Object.keys(e).length) { document.getElementById(`gst-${e.gstNumber ? "gstin" : "reason"}-${f.customerId}`)?.focus(); return; }
    setSaving(true);
    try {
      await apiClient.post(`/customers/${f.customerId}/correct-gstin`, { ...(gstin.trim() ? { gstNumber: normalizeGstin(gstin) } : {}), ...(state ? { state } : {}), reason: reason.trim() });
      toast({ title: "Customer corrected", description: "Issued invoices keep the details they were issued with." });
      onDone();
    } catch (err: any) {
      const fe: Record<string, string> = {};
      for (const x of err?.fieldErrors || []) fe[x.path === "gstNumber" || x.path === "state" ? "gstNumber" : x.path] = x.msg;
      setErrors(Object.keys(fe).length ? fe : { form: err?.message || "Could not save" });
    } finally { setSaving(false); }
  };
  const showHistory = async () => {
    try { setHistory((await apiClient.get<{ history: HistoryRow[] }>(`/customers/${f.customerId}/gstin-history`)).history); } catch { setHistory([]); }
  };

  return (
    <tr className="border-t align-top" data-testid={`gstin-row-${f.name}`}>
      <td className="px-3 py-3"><div className="font-medium">{f.name}</div><div className="text-xs text-muted-foreground">{LABEL[f.code]} — {f.message}</div></td>
      <td className="px-3 py-3 font-mono text-xs">{f.gstNumber}<div className="font-sans text-muted-foreground">{f.state || "No state"}</div></td>
      <td className="min-w-[320px] px-3 py-3">
        {canEdit ? (
          <div className="space-y-2">
            <div className="space-y-1"><Label htmlFor={`gst-gstin-${f.customerId}`}>Corrected GSTIN</Label>
              <Input id={`gst-gstin-${f.customerId}`} value={gstin} maxLength={15} aria-invalid={!!errors.gstNumber} onChange={(e) => { const v = e.target.value.toUpperCase(); setGstin(v); if (!state) setState(stateFromGstin(v)); setErrors({}); }} />
              {errors.gstNumber && <p className="text-xs text-destructive" role="alert">{errors.gstNumber}</p>}</div>
            <div className="space-y-1"><Label htmlFor={`gst-state-${f.customerId}`}>State</Label>
              <select id={`gst-state-${f.customerId}`} value={state} onChange={(e) => setState(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                <option value="">Select state</option>{GST_STATES.map((s) => <option key={s.code} value={s.name}>{s.name}</option>)}</select></div>
            {warn && <p className="text-xs text-amber-600" role="status">{warn}</p>}
            <div className="space-y-1"><Label htmlFor={`gst-reason-${f.customerId}`}>Reason *</Label>
              <Input id={`gst-reason-${f.customerId}`} value={reason} aria-invalid={!!errors.reason} onChange={(e) => { setReason(e.target.value); setErrors((x) => ({ ...x, reason: "" })); }} placeholder="e.g. Matched the registration certificate" />
              {errors.reason && <p className="text-xs text-destructive" role="alert">{errors.reason}</p>}</div>
            {errors.form && <p className="text-xs text-destructive" role="alert">{errors.form}</p>}
            <div className="flex gap-2"><Button size="sm" onClick={save} disabled={saving} aria-label={`Save correction for ${f.name}`}>{saving ? "Saving…" : "Save correction"}</Button>
              <Button size="sm" variant="ghost" onClick={showHistory} aria-label={`History for ${f.name}`}><History className="mr-1 h-3.5 w-3.5" />History</Button></div>
            {history && (history.length === 0 ? <p className="text-xs text-muted-foreground">No corrections recorded.</p> : (
              <ul className="space-y-1 text-xs">{history.map((h, i) => <li key={i}>{fmtDateTime(h.at)} · {h.by}: {h.before?.gstNumber || "—"} / {h.before?.state || "—"} → {h.after?.gstNumber || "—"} / {h.after?.state || "—"}</li>)}</ul>))}
          </div>
        ) : <span className="text-xs text-muted-foreground">You can view this list but not correct customers.</span>}
      </td>
    </tr>
  );
}

export default function GstinAudit() {
  const { hasPermission } = useAuth();
  const canEdit = hasPermission("Customers: Create & Edit");
  const audit = useLoader((signal) => apiClient.getWithSignal<{ checked: number; count: number; findings: Finding[] }>("/customers/gstin-audit", undefined, signal), []);
  const [type, setType] = useState("all");
  const [q, setQ] = useState("");
  const rows = useMemo(() => (audit.data?.findings || []).filter((f) => (type === "all" || f.code === type) && (!q || f.name.toLowerCase().includes(q.toLowerCase()))), [audit.data, type, q]);

  return (
    <PageShell>
      <PageHeader eyebrow="Customers" title="GSTIN audit" description="Customers whose GSTIN is malformed, fails its check digit, or is registered in a different state from the customer's state. Correcting a customer never changes invoices already issued: they keep the details they were issued with." />
      <Panel title="Customers to check" count={audit.data ? rows.length : undefined} countTone={rows.length ? "warning" : "default"}>
        <div className="flex flex-wrap items-end gap-3 p-4">
          <div className="space-y-1"><Label htmlFor="gst-search">Customer</Label><Input id="gst-search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name" /></div>
          <div className="space-y-1"><Label htmlFor="gst-type">Finding</Label>
            <select id="gst-type" value={type} onChange={(e) => setType(e.target.value)} className="flex h-10 rounded-md border border-input bg-background px-3 text-sm">
              <option value="all">All findings</option>{Object.entries(LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></div>
          <p className="ml-auto text-sm text-muted-foreground">{audit.data ? `${audit.data.count} of ${audit.data.checked} customers with a GSTIN need attention` : ""}</p>
        </div>
        {audit.error && !audit.data ? <ErrorState error={audit.error} onRetry={audit.reload} what="the GSTIN audit" /> : !audit.data ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : rows.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground" role="status">{audit.data.count === 0 ? "Every customer GSTIN is valid and matches its state." : "No customers match this filter."}</p>
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs uppercase text-muted-foreground"><th className="px-3 py-2">Customer / finding</th><th className="px-3 py-2">GSTIN / state</th><th className="px-3 py-2">Correction</th></tr></thead>
            <tbody>{rows.map((f) => <CorrectionRow key={`${f.customerId}-${f.gstNumber}-${f.state}`} f={f} canEdit={canEdit} onDone={audit.reload} />)}</tbody></table></div>
        )}
      </Panel>
    </PageShell>
  );
}
