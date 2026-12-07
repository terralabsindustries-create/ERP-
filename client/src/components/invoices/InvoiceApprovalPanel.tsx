import { useState } from "react";
import { BadgeCheck, History, RotateCcw, XCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { StatusPill, type PillTone } from "@/components/data";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import apiClient, { type ApprovalStatus, type InvoiceApproval } from "@/lib/apiClient";
import { fmtDateTime } from "@/lib/format";

export const APPROVAL_META: Record<ApprovalStatus, { label: string; tone: PillTone }> = {
  pending: { label: "Awaiting approval", tone: "warning" },
  approved: { label: "Approved", tone: "success" },
  rejected: { label: "Rejected", tone: "danger" }
};
/** Bills without a review record (made before the review step) count as approved. */
export const approvalOf = (inv?: { approval?: InvoiceApproval | null } | null): ApprovalStatus => inv?.approval?.status || "approved";
/** The admin and "Invoicing: Approve" logins review bills. */
export const useCanApprove = () => {
  const { user, hasPermission } = useAuth();
  return user?.role === "admin" || hasPermission("Invoicing: Approve");
};

const ACTION: Record<string, string> = {
  submitted: "Sent for review",
  resubmitted: "Sent for review again",
  approved: "Approved",
  auto_approved: "Approved on creation",
  rejected: "Rejected",
  reopened: "Reopened for review"
};

/**
 * The printing team's review of one bill: where it stands, the trail of
 * decisions, and — for reviewers — Approve, Reject (with what to change) and
 * Reopen. The server re-checks every rule (routes/invoiceApprovals.js).
 */
export function InvoiceApprovalPanel({ invoice, onChanged }: { invoice: { _id?: string; id?: string; invoiceNumber: string; status: string; approval?: InvoiceApproval | null }; onChanged: () => void }) {
  const canApprove = useCanApprove();
  const { toast } = useToast();
  const [mode, setMode] = useState<null | "reject" | "reopen">(null);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  const id = invoice._id || invoice.id || "";
  const status = approvalOf(invoice);
  const meta = APPROVAL_META[status];
  const history = invoice.approval?.history || [];

  const act = async (fn: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await fn();
      toast({ title: done });
      setMode(null);
      setText("");
      onChanged();
    } catch (e) {
      toast({ title: "Not saved", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="space-y-3 rounded-lg border p-4" aria-label="Printing team review">
      <div className="flex flex-wrap items-center gap-2">
        <BadgeCheck className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Printing team review</h3>
        <StatusPill tone={meta.tone}>{meta.label}</StatusPill>
        {invoice.approval?.decidedByName && status !== "pending" && (
          <span className="text-xs text-muted-foreground">
            by {invoice.approval.decidedByName}
            {invoice.approval.decidedAt ? `, ${fmtDateTime(invoice.approval.decidedAt)}` : ""}
          </span>
        )}
        {canApprove && invoice.status !== "cancelled" && (
          <div className="ml-auto flex gap-2">
            {(status === "pending" || status === "rejected") && (
              <Button size="sm" onClick={() => act(() => apiClient.approveInvoice(id), `${invoice.invoiceNumber} approved`)} loading={busy && !mode}>
                <BadgeCheck /> Approve
              </Button>
            )}
            {status === "pending" && (
              <Button size="sm" variant="outline" onClick={() => setMode(mode === "reject" ? null : "reject")}>
                <XCircle /> Reject
              </Button>
            )}
            {status === "approved" && (
              <Button size="sm" variant="outline" onClick={() => setMode(mode === "reopen" ? null : "reopen")}>
                <RotateCcw /> Reopen review
              </Button>
            )}
          </div>
        )}
      </div>
      {status === "rejected" && invoice.approval?.note && (
        <p className="rounded-md bg-destructive-soft px-3 py-2 text-sm text-destructive-strong">To change: {invoice.approval.note}</p>
      )}
      {status === "pending" && !canApprove && (
        <p className="text-sm text-muted-foreground">Printing team review is optional. You can print, send, and record payment with the usual permissions.</p>
      )}
      {mode && (
        <div className="space-y-2">
          <Label htmlFor={`approval-${mode}-${id}`}>{mode === "reject" ? "What needs changing?" : "Why does it need another look?"}</Label>
          <Textarea id={`approval-${mode}-${id}`} rows={2} maxLength={500} value={text} onChange={(e) => setText(e.target.value)} />
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setMode(null)}>
              Cancel
            </Button>
            <Button
              size="sm"
              variant={mode === "reject" ? "destructive" : "default"}
              disabled={text.trim().length < 3}
              loading={busy}
              onClick={() =>
                mode === "reject"
                  ? act(() => apiClient.rejectInvoice(id, text.trim()), `${invoice.invoiceNumber} sent back`)
                  : act(() => apiClient.reopenInvoice(id, text.trim()), `${invoice.invoiceNumber} reopened`)
              }
            >
              {mode === "reject" ? "Reject" : "Reopen"}
            </Button>
          </div>
        </div>
      )}
      {history.length > 0 && (
        <details className="text-xs text-muted-foreground">
          <summary className="flex cursor-pointer items-center gap-1">
            <History className="h-3.5 w-3.5" /> Review history ({history.length})
          </summary>
          <ol className="mt-2 space-y-1 border-l pl-3">
            {history.map((h, i) => (
              <li key={i}>
                <span className="font-medium text-foreground">{ACTION[h.action] || h.action}</span> — {h.byName || "System"}, {fmtDateTime(h.at)}
                {h.note ? `: ${h.note}` : ""}
              </li>
            ))}
          </ol>
        </details>
      )}
    </section>
  );
}
