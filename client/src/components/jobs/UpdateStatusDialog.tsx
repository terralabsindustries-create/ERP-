import React, { useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { crossesProofGate } from "@/lib/printWorkflow";
import { useJobStages } from "@/hooks/useJobStages";
import { ProofGatePanel, type ProofGateState } from "@/components/jobs/ProofGatePanel";
import { useToast } from "@/hooks/use-toast";
import apiClient from "@/lib/apiClient";

interface UpdateStatusDialogProps {
  jobId: string;
  currentStatus: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onStatusUpdated?: () => void;
}

export function UpdateStatusDialog({
  jobId,
  currentStatus,
  open,
  onOpenChange,
  onStatusUpdated
}: UpdateStatusDialogProps) {
  const { toast } = useToast();
  const { statusStages } = useJobStages();
  // Every job status, under the business's names and in its board order.
  const statusOptions = statusStages.map((stage) => ({ value: stage.status, label: stage.label }));
  const [newStatus, setNewStatus] = useState(currentStatus);
  const [notes, setNotes] = useState("");
  const [loading, setLoading] = useState(false);
  // Marking the work complete can tell the customer at once (WhatsApp / email).
  const [notify, setNotify] = useState<{ whatsapp: boolean; email: boolean }>({ whatsapp: false, email: false });
  const [gate, setGate] = useState<ProofGateState>({ ready: false });
  const gated = crossesProofGate(currentStatus, newStatus);
  const completing = newStatus === "completed" && currentStatus !== "completed";

  console.log('🔄 UpdateStatusDialog props:', { jobId, currentStatus, open });

  // Update newStatus when currentStatus changes
  React.useEffect(() => {
    console.log('🔄 UpdateStatusDialog - currentStatus changed to:', currentStatus);
    setNewStatus(currentStatus);
  }, [currentStatus]);

  const handleSubmit = async () => {
    if (!newStatus) {
      toast({
        title: "Missing Information",
        description: "Please select a status",
        variant: "destructive",
      });
      return;
    }

    try {
      setLoading(true);

      const response = await apiClient.updateJobStatus(jobId, newStatus, notes, gate.exemption);
      console.log('💼 Job status updated:', response);

      toast({
        title: "Status Updated",
        description: `Job status has been updated to ${newStatus}`,
      });
      const channels = completing ? ([...(notify.whatsapp ? ["whatsapp"] : []), ...(notify.email ? ["email"] : [])] as ("whatsapp" | "email")[]) : [];
      if (channels.length) {
        // Each channel's real result: nothing is claimed as sent unless the provider accepted it.
        // WhatsApp "accepted" is not "delivered": the job shows delivery once WhatsApp confirms it.
        const label: Record<string, string> = { sent: "sent", accepted: "accepted, delivery not confirmed yet", not_configured: "not set up — nothing sent", no_contact: "no contact details — nothing sent", failed: "failed — nothing sent" };
        const describe = (r: { status: string; via?: string }) =>
          r.status === "accepted" && r.via !== "template" ? `${label.accepted} (free text reaches only customers who messaged you in the last 24 hours)` : label[r.status] || r.status;
        try {
          const res = await apiClient.notifyJobReady(jobId, channels);
          toast({ title: "Customer told", description: Object.entries(res.results).map(([c, r]) => `${c === "whatsapp" ? "WhatsApp" : "Email"}: ${describe(r)}`).join(" · ") });
        } catch (e) {
          const results = (e as { details?: { results?: Record<string, { status: string; message?: string }> } }).details?.results;
          toast({
            title: "The customer was not notified",
            description: results ? Object.entries(results).map(([c, r]) => `${c === "whatsapp" ? "WhatsApp" : "Email"}: ${label[r.status] || r.status}${r.message ? ` (${r.message})` : ""}`).join(" · ") : e instanceof Error ? e.message : undefined,
            variant: "destructive"
          });
        }
      }
      setNotify({ whatsapp: false, email: false });
      
      onOpenChange(false);
      onStatusUpdated?.();
    } catch (error) {
      console.error('Error updating job status:', error);
      toast({
        title: (error as { code?: string } | null)?.code === "PROOF_APPROVAL_REQUIRED" ? "Proof approval required" : "Error",
        description: error instanceof Error && error.message ? error.message : "Failed to update job status",
        variant: "destructive",
      });
    } finally {
      setLoading(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Update Job Status</DialogTitle>
        </DialogHeader>

        <div className="space-y-4">
          <div>
            <Label htmlFor="status">New Status</Label>
            <Select value={newStatus} onValueChange={setNewStatus}>
              <SelectTrigger>
                <SelectValue placeholder="Select status" />
              </SelectTrigger>
              <SelectContent>
                {statusOptions.map((status) => (
                  <SelectItem key={status.value} value={status.value}>
                    {status.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          {gated && <ProofGatePanel jobId={jobId} onChange={setGate} />}

          <div>
            <Label htmlFor="notes">Notes (Optional)</Label>
            <Textarea
              id="notes"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Add any notes about this status change..."
              rows={3}
            />
          </div>

          {completing && (
            <div className="space-y-1.5 rounded-md border p-3">
              <p className="text-sm font-medium">Tell the customer it&apos;s ready</p>
              <div className="flex gap-6 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={notify.whatsapp} onChange={(e) => setNotify((n) => ({ ...n, whatsapp: e.target.checked }))} /> WhatsApp</label>
                <label className="flex items-center gap-2"><input type="checkbox" className="h-4 w-4 accent-primary" checked={notify.email} onChange={(e) => setNotify((n) => ({ ...n, email: e.target.checked }))} /> Email</label>
              </div>
              <p className="text-xs text-muted-foreground">Uses your WhatsApp Business and email set-up; you&apos;ll see whether each was actually sent.</p>
            </div>
          )}

          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>
              Cancel
            </Button>
            <Button 
              onClick={handleSubmit} 
              disabled={loading || !newStatus || (gated && !gate.ready)}
            >
              {loading ? "Updating..." : "Update Status"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
