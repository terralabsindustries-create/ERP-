import { useState } from "react";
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
import { fitsMethod, paymentAccountsApi } from "@/lib/api/paymentAccounts";
import { fmtDate, fmtDateTime, formatINR } from "@/lib/format";

/*
  Orphaned account references (backend reconciliation check account_references).
  Read-only report plus two audited options: re-link the record to an existing
  account of this business, or note that it was reviewed. Nothing here deletes
  or creates a transaction, and amounts and dates are never changed.
*/
interface Finding { code: "ACCOUNT_MISSING" | "ACCOUNT_OTHER_BUSINESS"; severity: string; entityType: "payment" | "account_transaction"; entityId: string; entityNumber?: string; message: string; found: { paymentAccountId: string; amount?: number; date?: string; party?: string; method?: string } }
interface Report { checks: { account_references?: { count: number; findings: Finding[]; error?: string } } }
interface Entry { action: string; record?: string; by: string; at: string; reason?: string; before?: { paymentAccountId?: string | null }; after?: { accountName?: string } }
const WHY = { ACCOUNT_MISSING: "Account no longer exists", ACCOUNT_OTHER_BUSINESS: "Account belongs to another business" } as const;

function Row({ f, canFix, accounts, onDone }: { f: Finding; canFix: boolean; accounts: { _id: string; nickname: string; kind: any; isActive?: boolean }[]; onDone: () => void }) {
  const { toast } = useToast();
  const usable = accounts.filter((a) => a.isActive !== false && (!f.found.method || fitsMethod(a.kind, f.found.method)));
  const [accountId, setAccountId] = useState("");
  const [reason, setReason] = useState("");
  const [err, setErr] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const run = async (kind: "relink" | "note") => {
    const e: Record<string, string> = {};
    if (kind === "relink" && !accountId) e.account = "Choose the account to link to";
    if (reason.trim().length < 5) e.reason = "Write why (at least 5 characters)";
    setErr(e);
    if (Object.keys(e).length) return;
    setBusy(true);
    try {
      if (kind === "relink") await apiClient.post("/reconciliation/relink-account", { entityType: f.entityType, entityId: f.entityId, accountId, reason: reason.trim() });
      else await apiClient.post("/reconciliation/review-note", { entityType: f.entityType, entityId: f.entityId, note: reason.trim() });
      toast({ title: kind === "relink" ? "Re-linked" : "Review noted", description: kind === "relink" ? "Only the account link changed; the amount and date are untouched." : undefined });
      onDone();
    } catch (x: any) { setErr({ form: x?.message || "Could not save" }); } finally { setBusy(false); }
  };
  return (
    <tr className="border-t align-top" data-testid={`orphan-${f.entityNumber}`}>
      <td className="px-3 py-3"><div className="font-mono text-xs font-semibold">{f.entityNumber}</div><div className="text-xs text-muted-foreground">{f.entityType === "payment" ? "Payment" : "Ledger entry"}{f.found.party ? ` · ${f.found.party}` : ""}</div></td>
      <td className="px-3 py-3 whitespace-nowrap">{formatINR(f.found.amount || 0)}<div className="text-xs text-muted-foreground">{fmtDate(f.found.date)}</div></td>
      <td className="px-3 py-3 text-xs">{WHY[f.code]}</td>
      <td className="min-w-[300px] px-3 py-3">
        {canFix ? (
          <div className="space-y-2">
            <div className="space-y-1"><Label htmlFor={`or-acc-${f.entityId}`}>Link to account</Label>
              <select id={`or-acc-${f.entityId}`} value={accountId} onChange={(e) => setAccountId(e.target.value)} className="flex h-9 w-full rounded-md border border-input bg-background px-2 text-sm">
                <option value="">Choose an account</option>{usable.map((a) => <option key={a._id} value={a._id}>{a.nickname}</option>)}</select>
              {err.account && <p className="text-xs text-destructive" role="alert">{err.account}</p>}</div>
            <div className="space-y-1"><Label htmlFor={`or-reason-${f.entityId}`}>Reason / note *</Label>
              <Input id={`or-reason-${f.entityId}`} value={reason} onChange={(e) => setReason(e.target.value)} aria-invalid={!!err.reason} />
              {err.reason && <p className="text-xs text-destructive" role="alert">{err.reason}</p>}</div>
            {err.form && <p className="text-xs text-destructive" role="alert">{err.form}</p>}
            <div className="flex gap-2"><Button size="sm" disabled={busy} onClick={() => run("relink")} aria-label={`Re-link ${f.entityNumber}`}>Re-link</Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={() => run("note")} aria-label={`Mark ${f.entityNumber} reviewed`}>Mark reviewed</Button></div>
          </div>
        ) : <span className="text-xs text-muted-foreground">Needs "Accounts: Correct Balance" to correct.</span>}
      </td>
    </tr>
  );
}

export default function AccountReconciliation() {
  const { hasPermission, user } = useAuth() as any;
  const canFix = user?.role === "admin" || hasPermission("Accounts: Correct Balance");
  const report = useLoader((s) => apiClient.getWithSignal<Report>("/reconciliation", { checks: "account_references" }, s), []);
  const trail = useLoader((s) => apiClient.getWithSignal<{ entries: Entry[] }>("/reconciliation/audit-trail", undefined, s), []);
  const accounts = useLoader(() => paymentAccountsApi.list(true), []);
  const check = report.data?.checks?.account_references;
  const findings = check?.findings || [];
  const refresh = () => { report.reload(); trail.reload(); };

  return (
    <PageShell>
      <PageHeader eyebrow="Accounts" title="Account reconciliation" description="Payments and ledger entries that point at a payment account that is missing or belongs to another business. Re-linking changes only the account; amounts and dates stay, and nothing is deleted or created." />
      <Panel title="Findings" count={report.data && !check?.error ? findings.length : undefined} countTone={findings.length ? "warning" : "default"}>
        {report.error && !report.data ? <ErrorState error={report.error} onRetry={report.reload} what="the reconciliation report" /> : !report.data ? <p className="p-6 text-sm text-muted-foreground">Loading…</p> : check?.error ? <p className="p-6 text-sm text-destructive" role="alert">{check.error}</p> : findings.length === 0 ? (
          <p className="p-6 text-sm text-muted-foreground" role="status">Every payment and ledger entry points at a valid account.</p>
        ) : (
          <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="text-xs uppercase text-muted-foreground"><th className="px-3 py-2">Record</th><th className="px-3 py-2">Amount / date</th><th className="px-3 py-2">Problem</th><th className="px-3 py-2">Reconcile</th></tr></thead>
            <tbody>{findings.map((f) => <Row key={`${f.entityType}-${f.entityId}-${f.found.paymentAccountId}`} f={f} canFix={canFix} accounts={(accounts.data as any) || []} onDone={refresh} />)}</tbody></table></div>
        )}
      </Panel>
      <Panel title="Audit trail">
        {(trail.data?.entries || []).length === 0 ? <p className="p-4 text-sm text-muted-foreground">No reconciliation actions yet.</p> : (
          <ul className="divide-y text-sm">{trail.data!.entries.map((e, i) => <li key={i} className="px-4 py-2">{fmtDateTime(e.at)} · {e.by} · <b>{e.action.startsWith("Account Link") ? "Re-linked" : "Reviewed"}</b> {e.record}{e.after?.accountName ? ` → ${e.after.accountName}` : ""} — {e.reason}</li>)}</ul>
        )}
      </Panel>
    </PageShell>
  );
}
