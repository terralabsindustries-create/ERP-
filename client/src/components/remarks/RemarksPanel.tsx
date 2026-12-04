import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, MessageSquareText, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatusPill } from "@/components/data";
import { useToast } from "@/hooks/use-toast";
import apiClient, { type RemarkKind, type RemarkRecord } from "@/lib/apiClient";
import { fmtDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";

const KIND: Record<RemarkKind, { label: string; tone: "neutral" | "warning" | "info" }> = {
  remark: { label: "Remark", tone: "neutral" },
  doubt: { label: "Doubt", tone: "warning" },
  edit: { label: "Edit needed", tone: "info" }
};

/**
 * The printing team's (and everyone's) internal remarks, doubts and edit
 * requests on a job ticket or a bill (backend routes/remarks.js). Never
 * printed on a customer document. On a bill, the job ticket's remarks show too.
 */
export function RemarksPanel({ entityType, entityId, className }: { entityType: "job" | "invoice"; entityId: string; className?: string }) {
  const { toast } = useToast();
  const [remarks, setRemarks] = useState<RemarkRecord[] | null>(null);
  const [canWrite, setCanWrite] = useState(false);
  const [error, setError] = useState("");
  const [kind, setKind] = useState<RemarkKind>("remark");
  const [text, setText] = useState("");
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setError("");
    try {
      const res = await apiClient.getRemarks(entityType, entityId, entityType === "invoice");
      setRemarks(res.remarks);
      setCanWrite(res.canWrite);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Remarks could not be loaded");
    }
  }, [entityType, entityId]);
  useEffect(() => {
    load();
  }, [load]);

  const add = async () => {
    if (!text.trim() || saving) return;
    setSaving(true);
    try {
      await apiClient.addRemark({ entityType, entityId, kind, text: text.trim() });
      setText("");
      setKind("remark");
      await load();
    } catch (e) {
      toast({ title: "Remark not saved", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    } finally {
      setSaving(false);
    }
  };
  const resolve = async (r: RemarkRecord, resolved: boolean) => {
    try {
      await apiClient.resolveRemark(r._id, resolved);
      await load();
    } catch (e) {
      toast({ title: "Not updated", description: e instanceof Error ? e.message : undefined, variant: "destructive" });
    }
  };

  const open = (remarks || []).filter((r) => !r.resolved).length;
  return (
    <section className={cn("space-y-3 rounded-lg border p-4", className)} aria-label="Remarks and doubts">
      <div className="flex items-center gap-2">
        <MessageSquareText className="h-4 w-4 text-muted-foreground" />
        <h3 className="text-sm font-semibold">Remarks, doubts & edits</h3>
        {open > 0 && <StatusPill tone="warning">{open} open</StatusPill>}
        <span className="ml-auto text-xs text-muted-foreground">Internal — never printed</span>
      </div>
      {error ? (
        <p className="text-sm text-destructive-strong">
          {error}{" "}
          <Button variant="link" size="sm" className="h-auto p-0" onClick={load}>
            Retry
          </Button>
        </p>
      ) : remarks === null ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : remarks.length === 0 ? (
        <p className="text-sm text-muted-foreground">No remarks yet.</p>
      ) : (
        <ul className="space-y-2">
          {remarks.map((r) => (
            <li key={r._id} className={cn("rounded-md border px-3 py-2 text-sm", r.resolved && "opacity-60")}>
              <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                <StatusPill tone={KIND[r.kind]?.tone || "neutral"}>{KIND[r.kind]?.label || r.kind}</StatusPill>
                {entityType === "invoice" && r.entityType === "job" && <span>(on the job ticket)</span>}
                <span className="font-medium text-foreground">{r.authorName}</span>
                <span>{fmtDateTime(r.createdAt)}</span>
                {r.resolved ? (
                  <span className="ml-auto flex items-center gap-1">
                    <CheckCircle2 className="h-3.5 w-3.5 text-success" /> Resolved{r.resolvedByName ? ` by ${r.resolvedByName}` : ""}
                    <Button variant="ghost" size="xs" onClick={() => resolve(r, false)} aria-label="Reopen remark">
                      <RotateCcw />
                    </Button>
                  </span>
                ) : (
                  <Button variant="ghost" size="xs" className="ml-auto" onClick={() => resolve(r, true)}>
                    Mark resolved
                  </Button>
                )}
              </div>
              <p className="mt-1 whitespace-pre-wrap break-words">{r.text}</p>
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <div className="space-y-2 border-t pt-3">
          <div className="grid gap-2 sm:grid-cols-[10rem_1fr]">
            <div className="space-y-1">
              <Label htmlFor={`remark-kind-${entityId}`} className="text-xs">
                Type
              </Label>
              <Select value={kind} onValueChange={(v) => setKind(v as RemarkKind)}>
                <SelectTrigger id={`remark-kind-${entityId}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="remark">Remark</SelectItem>
                  <SelectItem value="doubt">Doubt / question</SelectItem>
                  <SelectItem value="edit">Edit needed</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label htmlFor={`remark-text-${entityId}`} className="text-xs">
                Note
              </Label>
              <Textarea id={`remark-text-${entityId}`} rows={2} maxLength={1000} value={text} onChange={(e) => setText(e.target.value)} placeholder="e.g. Customer name spelling to confirm; bleed missing on page 2" />
            </div>
          </div>
          <div className="flex justify-end">
            <Button size="sm" onClick={add} loading={saving} disabled={!text.trim()}>
              Add {KIND[kind].label.toLowerCase()}
            </Button>
          </div>
        </div>
      )}
    </section>
  );
}
