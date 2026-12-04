import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CheckCircle2, ShieldAlert } from "lucide-react";
import { Checkbox } from "@/components/ui/checkbox";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import apiClient, { type JobProofStatus } from "@/lib/apiClient";
import { fmtDate } from "@/lib/format";

export interface ProofGateState {
  /** The job may move: its proof is approved, an exemption is on record, or a valid exemption is being applied. */
  ready: boolean;
  exemption?: { reason: string };
}

/**
 * Shown where a job is about to reach Proof Approved. Says whether the proof is
 * approved and, if not, why; people with "Jobs: Proof Exemption" can apply an
 * exemption with a reason. Everyone else is sent to Proofing — the server
 * refuses a bypass either way.
 */
export function ProofGatePanel({ jobId, onChange }: { jobId: string; onChange: (s: ProofGateState) => void }) {
  const [info, setInfo] = useState<JobProofStatus | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [apply, setApply] = useState(false);
  const [reason, setReason] = useState("");
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    let live = true;
    setInfo(null); setError(null); onChange({ ready: false });
    apiClient.getJobProofStatus(jobId).then((r) => { if (live) setInfo(r); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "Could not read the proof status"); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [jobId]);

  const reasonProblem = apply && reason.trim().length < 5 ? "Give a reason of at least 5 characters." : null;
  useEffect(() => {
    if (!info) return;
    if (info.proof.approved || info.exemption) onChange({ ready: true });
    else if (apply && !reasonProblem) onChange({ ready: true, exemption: { reason: reason.trim() } });
    else onChange({ ready: false });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [info, apply, reason]);

  if (error) return <p className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-sm text-destructive" role="alert">{error}</p>;
  if (!info) return <p className="text-sm text-muted-foreground" role="status">Checking the proof…</p>;

  if (info.proof.approved) {
    return (
      <div className="flex items-start gap-2 rounded-md border border-emerald-500/40 bg-emerald-500/10 px-3 py-2 text-sm" role="status" data-testid="proof-gate-ok">
        <CheckCircle2 className="mt-0.5 h-4 w-4 text-emerald-600" />
        <span>Proof {info.proof.proofNumber} (v{info.proof.version}) approved{info.proof.approvedByName ? ` by ${info.proof.approvedByName}` : ""}{info.proof.approvedAt ? ` on ${fmtDate(info.proof.approvedAt)}` : ""}.</span>
      </div>
    );
  }
  if (info.exemption) {
    return (
      <div className="rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" role="status" data-testid="proof-exempted">
        <p className="font-medium">Proof approval was skipped for this job.</p>
        <p>Reason: {info.exemption.reason}</p>
        <p className="text-muted-foreground">By {info.exemption.byName || "unknown"}{info.exemption.at ? ` on ${fmtDate(info.exemption.at)}` : ""}.</p>
      </div>
    );
  }
  return (
    <div className="space-y-2 rounded-md border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-sm" data-testid="proof-gate-blocked">
      <div className="flex items-start gap-2">
        <ShieldAlert className="mt-0.5 h-4 w-4 text-amber-600" />
        <div>
          <p className="font-medium">Proof approval is required before this job can move on.</p>
          <p>{info.proof.reason}</p>
          <Link to="/proofing" className="text-primary underline underline-offset-2">Open Proofing</Link>
        </div>
      </div>
      {info.canExempt ? (
        <div className="space-y-2 border-t pt-2">
          <label className="flex items-center gap-2"><Checkbox checked={apply} onCheckedChange={(v) => setApply(v === true)} aria-label="Apply proof exemption" /> Apply an exemption (no proof needed for this job)</label>
          {apply && (
            <div className="space-y-1">
              <Label htmlFor="proof-exempt-reason">Reason for skipping proof approval *</Label>
              <Textarea id="proof-exempt-reason" rows={2} value={reason} onBlur={() => setTouched(true)} onChange={(e) => setReason(e.target.value)} aria-invalid={touched && !!reasonProblem} placeholder="e.g. Reprint of artwork the customer already approved" />
              {(touched || reason) && reasonProblem && <p className="text-xs text-destructive" role="alert">{reasonProblem}</p>}
              <p className="text-xs text-muted-foreground">Recorded on the job with your name and the time, and in the audit log.</p>
            </div>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground">Only logins allowed to skip proof approval can bypass this.</p>
      )}
    </div>
  );
}
