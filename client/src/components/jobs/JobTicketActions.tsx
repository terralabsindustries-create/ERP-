import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { RemarksPanel } from "@/components/remarks/RemarksPanel";
import { useToast } from "@/hooks/use-toast";
import apiClient, { type JobBillingHold, type JobNotifyOptions, type JobReadyResult } from "@/lib/apiClient";
import { fmtDateTime } from "@/lib/format";
import { printOutcomeMessage } from "@/lib/printPdf";

export type JobLike = { id?: string; _id?: string; title?: string; billingHold?: JobBillingHold | null; status?: string };
const idOf = (job: JobLike) => job.id || job._id || "";

/** Print or download the job ticket PDF (GET /api/jobs/:id/pdf). */
export function useJobTicketPdf() {
  const { toast } = useToast();
  const failed = (e: unknown) => toast({ title: "Could not get the job ticket", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
  return {
    print: async (job: JobLike, prices = true) => {
      try {
        const note = printOutcomeMessage(await apiClient.printJobTicketPDF(idOf(job), job.title, { prices }), `Job ticket ${job.title || ""}`);
        if (note) toast(note);
      } catch (e) {
        failed(e);
      }
    },
    download: (job: JobLike, prices = true) => apiClient.downloadJobTicketPDF(idOf(job), job.title, { prices }).catch(failed)
  };
}

/** Mark a job "Not billed – do not invoice", or lift that ("Jobs: Billing Hold"). */
export function JobBillingHoldDialog({ job, onOpenChange, onChanged }: { job: JobLike | null; onOpenChange: (o: boolean) => void; onChanged: () => void }) {
  const { toast } = useToast();
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const holding = !job?.billingHold?.active;
  const save = async () => {
    if (!job) return;
    setBusy(true);
    try {
      await apiClient.setJobBillingHold(idOf(job), holding, reason.trim() || undefined);
      toast({ title: holding ? "Marked “Not billed – do not invoice”" : "The job can be invoiced again" });
      setReason("");
      onOpenChange(false);
      onChanged();
    } catch (e) {
      toast({ title: "Not changed", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!job} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{holding ? "Do not invoice this job?" : "Allow invoicing again?"}</DialogTitle>
          <DialogDescription>
            {holding
              ? `"${job?.title || ""}" will show as Not billed and no invoice can be raised for it — from the job, the invoice form, a quotation or a sales order — until someone with "Jobs: Billing Hold" removes this.`
              : `Set by ${job?.billingHold?.setByName || "someone"}${job?.billingHold?.reason ? `: ${job.billingHold.reason}` : ""}.`}
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-1.5">
          <Label htmlFor="hold-reason">{holding ? "Reason (required)" : "Note (optional)"}</Label>
          <Textarea id="hold-reason" rows={2} maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={holding ? "e.g. Free reprint; billed with the main order" : ""} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button onClick={save} loading={busy} disabled={holding && reason.trim().length < 3}>
            {holding ? "Mark not billed" : "Remove hold"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Remarks, doubts and edit requests on a job ticket. */
export function JobRemarksDialog({ job, onOpenChange }: { job: JobLike | null; onOpenChange: (o: boolean) => void }) {
  return (
    <Dialog open={!!job} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Remarks — {job?.title}</DialogTitle>
          <DialogDescription>Notes for the team on this job ticket. They are never printed for the customer.</DialogDescription>
        </DialogHeader>
        {job && <RemarksPanel entityType="job" entityId={idOf(job)} className="border-0 p-0" />}
      </DialogContent>
    </Dialog>
  );
}

const RESULT: Record<string, string> = { sent: "Sent", accepted: "Accepted by WhatsApp — delivery not confirmed", not_configured: "Not set up — nothing sent", no_contact: "No contact details — nothing sent", failed: "Failed — nothing sent" };
/** Delivery status of an earlier WhatsApp notice, as Meta last reported it. */
const NOTICE: Record<string, string> = { accepted: "Accepted, delivery unknown", sent: "Sent", delivered: "Delivered", read: "Read", failed: "Not delivered" };

/**
 * Tell the customer their completed job is ready, by WhatsApp and/or email
 * (POST /api/jobs/:id/notify-ready). Each channel's real result is shown:
 * nothing is reported as sent unless the provider accepted it.
 */
export function NotifyCustomerDialog({ job, onOpenChange }: { job: JobLike | null; onOpenChange: (o: boolean) => void }) {
  const [whatsapp, setWhatsapp] = useState(true);
  const [email, setEmail] = useState(true);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Record<string, JobReadyResult> | null>(null);
  const [error, setError] = useState("");
  const [options, setOptions] = useState<JobNotifyOptions | null>(null);
  const jobId = job ? idOf(job) : "";
  const loadOptions = () => {
    if (!jobId) return;
    apiClient.getJobNotifyOptions(jobId).then(setOptions).catch(() => setOptions(null));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { setOptions(null); loadOptions(); }, [jobId]);
  const wa = options?.whatsapp;
  const lastNotice = options?.notices?.[0];
  const send = async () => {
    if (!job) return;
    setBusy(true);
    setError("");
    setResults(null);
    try {
      const res = await apiClient.notifyJobReady(idOf(job), [...(whatsapp ? ["whatsapp" as const] : []), ...(email ? ["email" as const] : [])], message.trim() || undefined);
      setResults(res.results);
      loadOptions();
    } catch (e) {
      const err = e as Error & { details?: { results?: Record<string, JobReadyResult> }; data?: { results?: Record<string, JobReadyResult> } };
      const r = err.data?.results || err.details?.results;
      if (r) setResults(r);
      else setError(err.message || "The customer was not notified.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog open={!!job} onOpenChange={(o) => { if (!o) { setResults(null); setError(""); } onOpenChange(o); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Tell the customer it&apos;s ready</DialogTitle>
          <DialogDescription>For “{job?.title}”. Uses your WhatsApp Business and email set-up.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="flex gap-6">
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={whatsapp} onCheckedChange={(c) => setWhatsapp(c === true)} /> WhatsApp</label>
            <label className="flex items-center gap-2 text-sm"><Checkbox checked={email} onCheckedChange={(c) => setEmail(c === true)} /> Email</label>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="notify-message">Message (optional)</Label>
            <Textarea id="notify-message" rows={3} maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} placeholder="Leave blank for: your job is complete and ready" />
            {whatsapp && wa?.connected && (
              <p className="text-xs text-muted-foreground" data-testid="notify-whatsapp-mode">
                {wa.mode === "template"
                  ? `WhatsApp sends your approved template “${wa.template?.name}”, which reaches the customer at any time. A typed message goes by email only.`
                  : "WhatsApp sends this as free text. WhatsApp delivers it only if the customer has messaged you in the last 24 hours. To reach customers at any time, choose an approved “job ready” template in Settings > WhatsApp."}
              </p>
            )}
          </div>
          {lastNotice && (
            <p className="rounded-md bg-muted/60 px-3 py-2 text-xs" data-testid="notify-last-notice">
              <span className="font-medium">Last WhatsApp notice{lastNotice.at ? ` (${fmtDateTime(lastNotice.at)})` : ""}:</span>{" "}
              <span className={lastNotice.status === "failed" ? "text-destructive-strong" : lastNotice.status === "accepted" ? "text-warning-strong" : "text-success-strong"}>{NOTICE[lastNotice.status] || lastNotice.status}</span>
              {lastNotice.status === "failed" && lastNotice.failureReason ? <span className="text-muted-foreground"> — {lastNotice.failureReason}</span> : null}
            </p>
          )}
          {results && (
            <ul className="space-y-1 rounded-md border p-3 text-sm" role="status">
              {Object.entries(results).map(([channel, r]) => (
                <li key={channel}>
                  <span className="font-medium">{channel === "whatsapp" ? "WhatsApp" : "Email"}:</span>{" "}
                  <span className={r.status === "sent" ? "text-success-strong" : r.status === "accepted" ? "text-warning-strong" : "text-destructive-strong"}>{RESULT[r.status] || r.status}{r.via === "template" && r.template ? ` (template “${r.template}”)` : ""}</span>
                  {r.message && r.status !== "sent" ? <span className="text-muted-foreground"> — {r.message}</span> : null}
                  {r.note ? <span className="block text-xs text-muted-foreground">{r.note}</span> : null}
                </li>
              ))}
            </ul>
          )}
          {error && <p className="text-sm text-destructive-strong" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>Close</Button>
          <Button onClick={send} loading={busy} disabled={!whatsapp && !email}>Send</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
