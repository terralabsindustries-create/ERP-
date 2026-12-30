/** Rename, add and delete from a board column's own menu. */
import { useState } from "react";
import { MoreHorizontal, Pencil, Plus, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { useToast } from "@/hooks/use-toast";
import { MAX_STAGES, newStage, type BoardStage, type JobStageConfig } from "@/lib/jobStages";
import { PRE_PRODUCTION_COLUMN, STAGES } from "@/lib/printWorkflow";

type Action = "rename" | "add" | "delete";

export interface StageEdit {
  action: Action;
  /** The column acted on; "add" without one puts the new stage near the end of the shop floor. */
  stage?: BoardStage;
  jobCount?: number;
}

export function StageActions({ stage, onEdit }: { stage: BoardStage; onEdit: (action: Action) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" className="shrink-0 rounded p-0.5 text-muted-foreground opacity-60 hover:bg-primary/[0.07] hover:opacity-100" aria-label={`Edit stage ${stage.label}`}>
          <MoreHorizontal className="h-4 w-4" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-44">
        <DropdownMenuItem onClick={() => onEdit("rename")} className="gap-2 text-[13px]">
          <Pencil className="h-3.5 w-3.5" /> Rename
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onEdit("add")} className="gap-2 text-[13px]">
          <Plus className="h-3.5 w-3.5" /> Add stage after
        </DropdownMenuItem>
        <DropdownMenuItem onClick={() => onEdit("delete")} className="gap-2 text-[13px] text-destructive focus:text-destructive">
          <Trash2 className="h-3.5 w-3.5" /> Delete
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

interface Props {
  edit: StageEdit;
  config: JobStageConfig;
  onSave: (config: JobStageConfig) => Promise<void>;
  onClose: () => void;
}

export function StageEditDialog({ edit, config, onSave, onClose }: Props) {
  const { toast } = useToast();
  const { action, stage, jobCount = 0 } = edit;
  const grouped = stage?.key === PRE_PRODUCTION_COLUMN;
  const [name, setName] = useState(action === "rename" ? stage!.label : "");
  const [saving, setSaving] = useState(false);
  const full = action === "add" && config.stages.length >= MAX_STAGES;
  // A standard step with jobs in it stays on the board, so none of them go out of sight.
  const held = action === "delete" && !grouped && !stage!.custom && jobCount > 0;

  const next = (): JobStageConfig => {
    const label = name.trim();
    if (action === "add") {
      const base = !stage ? "quality_check" : grouped ? "quotation_sent" : stage.status;
      const after = grouped ? "quotation_sent" : stage?.key ?? "quality_check";
      const list = [...config.stages];
      list.splice(list.findIndex((s) => s.key === after) + 1, 0, newStage(base, label));
      return { ...config, stages: list };
    }
    if (grouped) return action === "rename" ? { ...config, preProductionLabel: label } : { ...config, preProductionHidden: true };
    if (action === "rename") return { ...config, stages: config.stages.map((s) => (s.key === stage!.key ? { ...s, label } : s)) };
    return {
      ...config,
      stages: stage!.custom
        ? config.stages.filter((s) => s.key !== stage!.key)
        : config.stages.map((s) => (s.key === stage!.key ? { ...s, hidden: true } : s)),
    };
  };

  const submit = async (event: React.FormEvent) => {
    event.preventDefault();
    setSaving(true);
    try {
      await onSave(next());
      toast({ title: "Board updated" });
      onClose();
    } catch (error) {
      toast({ title: "Could not save the board", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
      setSaving(false);
    }
  };

  const title = action === "add" ? "Add stage" : action === "rename" ? `Rename ${stage!.label}` : `Delete ${stage!.label}?`;
  const countsAs = stage && !grouped ? STAGES.find((s) => s.status === stage.status)?.label : null;
  const description = full
    ? `A board can have at most ${MAX_STAGES} stages.`
    : action === "add"
      ? "Everyone in your business will see it."
      : action === "rename"
        ? "The new name shows for everyone in your business."
        : held
          ? `This standard step holds ${jobCount} job${jobCount === 1 ? "" : "s"}. Move ${jobCount === 1 ? "it" : "them"} to another stage first.`
          : grouped
            ? "The column is removed from the shop floor. Its enquiries and quotes stay in All stages and Job Tickets."
            : stage!.custom
              ? `Its jobs go back to ${countsAs}. No job is deleted.`
              : "The column is removed from the board. You can show it again under Customise stages.";

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-4">
          {action !== "delete" && !full && (
            <Input autoFocus maxLength={40} value={name} onChange={(e) => setName(e.target.value)} placeholder="Stage name" aria-label="Stage name" />
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>{held || full ? "Close" : "Cancel"}</Button>
            {!held && !full && (
              <Button type="submit" variant={action === "delete" ? "destructive" : "default"} disabled={saving || (action !== "delete" && !name.trim())}>
                {saving ? "Saving…" : action === "delete" ? "Delete" : "Save"}
              </Button>
            )}
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
