import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ClipboardCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ErrorState } from "@/components/common/LoadState";
import { PageHeader } from "@/components/layout/PageHeader";
import { PageShell } from "@/components/layout/PageShell";
import { StatusPill } from "@/components/data";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import apiClient, { type CollectionVerificationRecord } from "@/lib/apiClient";
import { istToday, paymentAccountsApi, type ClosingRow } from "@/lib/api/paymentAccounts";
import { fmtDateTime, formatINR } from "@/lib/format";
import { cn } from "@/lib/utils";

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 864e5).toISOString().slice(0, 10);

/**
 * End-of-day collection verification: for each payment account (cash drawer,
 * Paytm, bank) the books' closing balance for the India-calendar day, the
 * amount actually counted, the variance, a required note, who verified and
 * when. A variance is posted with the existing balance-adjustment entry unless
 * left for investigation. One verification per account per day.
 * Backend: POST /api/payment-accounts/:id/verify-day, GET /verifications.
 */
export default function CollectionVerification() {
  const { hasPermission } = useAuth();
  const canVerify = hasPermission("Accounts: Create & Edit");
  const { toast } = useToast();
  const [day, setDay] = useState(istToday());
  const [rows, setRows] = useState<ClosingRow[] | null>(null);
  const [done, setDone] = useState<CollectionVerificationRecord[]>([]);
  const [history, setHistory] = useState<CollectionVerificationRecord[]>([]);
  const [error, setError] = useState<unknown>(null);
  const [form, setForm] = useState<Record<string, { counted: string; note: string; adjust: boolean }>>({});
  const [saving, setSaving] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    setRows(null);
    try {
      const [summary, today, recent] = await Promise.all([
        paymentAccountsApi.summary({ from: day, to: day }),
        apiClient.getCollectionVerifications({ from: day, to: day }),
        apiClient.getCollectionVerifications({ from: shift(istToday(), -30), to: istToday() })
      ]);
      setRows(summary.accounts.filter((a) => a.isActive || Math.abs(a.closing) > 0.005));
      setDone(today.verifications);
      setHistory(recent.verifications);
    } catch (e) {
      setError(e);
    }
  }, [day]);
  useEffect(() => {
    load();
  }, [load]);

  const field = (id: string) => form[id] || { counted: "", note: "", adjust: true };
  const set = (id: string, patch: Partial<{ counted: string; note: string; adjust: boolean }>) => setForm((f) => ({ ...f, [id]: { ...field(id), ...patch } }));

  const verify = async (row: ClosingRow) => {
    const f = field(row._id);
    setSaving(row._id);
    try {
      await apiClient.verifyCollectionDay(row._id, { day, counted: Number(f.counted), note: f.note.trim(), adjust: f.adjust });
      toast({ title: `${row.nickname} verified for ${day}` });
      setForm((x) => ({ ...x, [row._id]: { counted: "", note: "", adjust: true } }));
      load();
    } catch (e) {
      toast({ title: "Not verified", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setSaving(null);
    }
  };

  return (
    <PageShell>
      <PageHeader
        eyebrow="Billing & finance"
        title="Day-end verification"
        description="Count what each account actually holds at the end of the day and record it against the books. A note is required; any variance is posted as a balance adjustment."
      />
      <div className="flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <Label htmlFor="verify-day">Day (India time)</Label>
          <Input id="verify-day" type="date" value={day} max={istToday()} onChange={(e) => e.target.value && setDay(e.target.value)} className="w-[170px]" />
        </div>
      </div>

      {error ? (
        <ErrorState error={error} what="the day's balances" onRetry={load} />
      ) : !rows ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">No payment accounts are set up. Add Cash, Paytm and bank accounts under Accounts first.</p>
      ) : (
        <div className="space-y-3">
          {rows.map((row) => {
            const v = done.find((x) => String(x.paymentAccountId) === String(row._id));
            const f = field(row._id);
            const counted = f.counted === "" ? null : Number(f.counted);
            const variance = counted === null || !Number.isFinite(counted) ? null : r2(counted - row.closing);
            return (
              <section key={row._id} className="rounded-xl border bg-card p-4 shadow-card" aria-label={`${row.nickname} verification`}>
                <div className="flex flex-wrap items-center gap-3">
                  <h2 className="font-semibold">{row.nickname}</h2>
                  <span className="text-xs text-muted-foreground">{row.kindLabel}</span>
                  <span className="ml-auto text-sm">
                    Books at day end: <span className="num font-semibold">{formatINR(row.closing)}</span>
                  </span>
                </div>
                {v ? (
                  <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-1 text-sm">
                    <StatusPill tone={Math.abs(v.variance) < 0.005 ? "success" : "warning"}>
                      <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" />
                      Verified
                    </StatusPill>
                    <span>Counted <span className="num font-semibold">{formatINR(v.counted)}</span></span>
                    <span>Expected <span className="num">{formatINR(v.expected)}</span></span>
                    <span className={cn(Math.abs(v.variance) >= 0.005 && "font-semibold text-warning-strong")}>Variance {formatINR(v.variance)}</span>
                    <span className="text-muted-foreground">by {v.verifiedByName}, {fmtDateTime(v.verifiedAt)}</span>
                    <p className="w-full text-muted-foreground">Note: {v.note}{v.adjustmentEntryId ? " · Adjustment posted" : Math.abs(v.variance) >= 0.005 ? " · Variance not posted (left for investigation)" : ""}</p>
                  </div>
                ) : canVerify ? (
                  <div className="mt-3 grid gap-3 sm:grid-cols-[12rem_1fr_auto] sm:items-end">
                    <div className="space-y-1">
                      <Label htmlFor={`counted-${row._id}`}>Counted amount (₹)</Label>
                      <Input id={`counted-${row._id}`} type="number" inputMode="decimal" step="0.01" value={f.counted} onChange={(e) => set(row._id, { counted: e.target.value })} />
                      {variance !== null && (
                        <p className={cn("text-xs", Math.abs(variance) < 0.005 ? "text-success-strong" : "text-warning-strong")}>
                          {Math.abs(variance) < 0.005 ? "Matches the books" : `${variance > 0 ? "Over" : "Short"} by ${formatINR(Math.abs(variance))}`}
                        </p>
                      )}
                    </div>
                    <div className="space-y-1">
                      <Label htmlFor={`note-${row._id}`}>Note (required)</Label>
                      <Textarea id={`note-${row._id}`} rows={1} maxLength={500} value={f.note} onChange={(e) => set(row._id, { note: e.target.value })} placeholder="e.g. Counted by Ravi at 8 pm; ₹20 short — change given" />
                      <div className="flex items-center gap-2">
                        <Checkbox id={`adjust-${row._id}`} checked={f.adjust} onCheckedChange={(c) => set(row._id, { adjust: c === true })} />
                        <Label htmlFor={`adjust-${row._id}`} className="text-xs font-normal">Post any variance as a balance adjustment</Label>
                      </div>
                    </div>
                    <Button onClick={() => verify(row)} loading={saving === row._id} disabled={f.counted === "" || !Number.isFinite(Number(f.counted)) || f.note.trim().length < 3}>
                      <ClipboardCheck /> Verify
                    </Button>
                  </div>
                ) : (
                  <p className="mt-2 text-sm text-muted-foreground">Not verified yet. Verifying needs "Accounts: Create & Edit".</p>
                )}
              </section>
            );
          })}
        </div>
      )}

      <section className="space-y-2" aria-label="Recent verifications">
        <h2 className="font-display text-base font-semibold">Last 30 days</h2>
        {history.length === 0 ? (
          <p className="text-sm text-muted-foreground">No verifications recorded.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60 text-left">
                <tr>
                  {["Day", "Account", "Expected", "Counted", "Variance", "Note", "Verified by"].map((h) => (
                    <th key={h} className={cn("px-3 py-2 font-medium", ["Expected", "Counted", "Variance"].includes(h) && "text-right")}>{h}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {history.map((v) => (
                  <tr key={v._id} className="border-t">
                    <td className="px-3 py-2 whitespace-nowrap">{v.day}</td>
                    <td className="px-3 py-2">{v.accountName}</td>
                    <td className="num px-3 py-2 text-right">{formatINR(v.expected)}</td>
                    <td className="num px-3 py-2 text-right">{formatINR(v.counted)}</td>
                    <td className={cn("num px-3 py-2 text-right", Math.abs(v.variance) >= 0.005 && "font-semibold text-warning-strong")}>{formatINR(v.variance)}</td>
                    <td className="px-3 py-2 max-w-[280px] truncate" title={v.note}>{v.note}</td>
                    <td className="px-3 py-2 whitespace-nowrap text-muted-foreground">{v.verifiedByName}, {fmtDateTime(v.verifiedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </PageShell>
  );
}
