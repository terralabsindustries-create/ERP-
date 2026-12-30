import { useState } from "react";
import { ArrowDown, ArrowUp, Eye, EyeOff, Plus, RotateCcw, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useToast } from "@/hooks/use-toast";
import { MAX_STAGES, mergeStages, newStage, toSetting, type BoardStage, type JobStageConfig, type StageSetting } from "@/lib/jobStages";
import { PRE_PRODUCTION_STAGE, STAGES } from "@/lib/printWorkflow";
import { cn } from "@/lib/utils";

interface Props {
  stages: BoardStage[];
  preProductionLabel: string;
  preProductionHidden: boolean;
  requireProofApproval: boolean;
  onSave: (config: JobStageConfig) => Promise<void>;
  onClose: () => void;
}

const builtIn = (status: string) => STAGES.find((s) => s.status === status)!;

/** Mount it only while open: the draft starts from the saved stages each time. */
export function CustomizeStagesDialog({ stages, preProductionLabel, preProductionHidden, requireProofApproval, onSave, onClose }: Props) {
  const { toast } = useToast();
  const [rows, setRows] = useState<StageSetting[]>(() => stages.map(toSetting));
  const [preLabel, setPreLabel] = useState(preProductionLabel);
  const [preHidden, setPreHidden] = useState(preProductionHidden);
  const [requireProof, setRequireProof] = useState(requireProofApproval);
  const [saving, setSaving] = useState(false);
  const unnamed = rows.some((r) => r.key !== r.base && !r.label.trim());

  const update = (key: string, patch: Partial<StageSetting>) =>
    setRows((list) => list.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const move = (index: number, by: -1 | 1) =>
    setRows((list) => {
      const next = [...list];
      [next[index], next[index + by]] = [next[index + by], next[index]];
      return next;
    });

  /** Puts an added stage right after the step it counts as. */
  const place = (list: StageSetting[], row: StageSetting) => {
    const rest = list.filter((r) => r.key !== row.key);
    const at = rest.reduce((last, r, i) => (r.base === row.base ? i : last), rest.length - 1);
    return [...rest.slice(0, at + 1), row, ...rest.slice(at + 1)];
  };

  const add = () => setRows((list) => place(list, newStage("quality_check", "New stage")));

  const save = async () => {
    setSaving(true);
    try {
      await onSave({ stages: rows.map((r) => ({ ...r, label: r.label.trim() })), preProductionLabel: preLabel.trim(), preProductionHidden: preHidden, requireProofApproval: requireProof });
      toast({ title: "Board updated" });
      onClose();
    } catch (error) {
      toast({ title: "Could not save the board", description: error instanceof Error ? error.message : "Please try again.", variant: "destructive" });
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && !saving && onClose()}>
      <DialogContent className="flex max-h-[85vh] max-w-2xl flex-col">
        <DialogHeader>
          <DialogTitle>Customise stages</DialogTitle>
          <DialogDescription>
            Changes apply to everyone in your business. An added stage counts as one of the standard steps for billing, proofing and reports.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto pr-1">
          <label className="flex items-center gap-2 pb-2 text-xs text-muted-foreground">
            <span className="w-48 shrink-0">Enquiry and quote column (shop floor)</span>
            <Input className="h-8" maxLength={40} value={preLabel} placeholder={PRE_PRODUCTION_STAGE.label} onChange={(e) => setPreLabel(e.target.value)} />
            <Button type="button" variant="ghost" size="icon" className="h-8 w-8 shrink-0" onClick={() => setPreHidden((v) => !v)} aria-label={preHidden ? "Show the enquiry and quote column" : "Hide the enquiry and quote column"} title={preHidden ? "Show on board" : "Remove from board"}>
              {preHidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
            </Button>
          </label>

          {rows.map((row, i) => {
            const custom = row.key !== row.base;
            const base = builtIn(row.base);
            const name = row.label || base.label;
            return (
              <div key={row.key} className={cn("flex items-center gap-2 rounded-lg border p-1.5", row.hidden && "opacity-55")}>
                <div className="flex flex-col">
                  <button type="button" className="text-muted-foreground hover:text-foreground disabled:opacity-25" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${name} up`}>
                    <ArrowUp className="h-3.5 w-3.5" />
                  </button>
                  <button type="button" className="text-muted-foreground hover:text-foreground disabled:opacity-25" disabled={i === rows.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${name} down`}>
                    <ArrowDown className="h-3.5 w-3.5" />
                  </button>
                </div>

                <input
                  type="color"
                  className="h-7 w-7 shrink-0 cursor-pointer rounded border bg-transparent p-0.5"
                  value={row.color || "#8a8578"}
                  onChange={(e) => update(row.key, { color: e.target.value })}
                  aria-label={`Colour of ${name}`}
                  title={row.color ? "Stage colour" : "Standard colour (pick one to change it)"}
                />
                <button
                  type="button"
                  className={cn("text-muted-foreground hover:text-foreground", !row.color && "invisible")}
                  onClick={() => update(row.key, { color: "" })}
                  aria-label={`Standard colour for ${name}`}
                  title="Back to the standard colour"
                >
                  <RotateCcw className="h-3 w-3" />
                </button>

                <Input
                  className="h-8 min-w-0 flex-1"
                  maxLength={40}
                  value={row.label}
                  placeholder={custom ? "Stage name" : base.label}
                  onChange={(e) => update(row.key, { label: e.target.value })}
                  aria-label={`Name of ${name}`}
                />

                {custom ? (
                  <Select value={row.base} onValueChange={(value) => setRows((list) => place(list, { ...row, base: value }))}>
                    <SelectTrigger className="h-8 w-[170px] shrink-0 text-xs" aria-label={`${name} counts as`}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {STAGES.map((s) => (
                        <SelectItem key={s.status} value={s.status}>Counts as {s.label}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="w-[170px] shrink-0 truncate text-xs text-muted-foreground">
                    {row.hidden ? "Hidden" : "Standard step"}
                  </span>
                )}

                {custom ? (
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8 text-destructive" onClick={() => setRows((list) => list.filter((r) => r.key !== row.key))} aria-label={`Delete ${name}`} title="Delete stage">
                    <Trash2 className="h-4 w-4" />
                  </Button>
                ) : (
                  <Button type="button" variant="ghost" size="icon" className="h-8 w-8" onClick={() => update(row.key, { hidden: !row.hidden })} aria-label={row.hidden ? `Show ${name}` : `Hide ${name}`} title={row.hidden ? "Show on board" : "Remove from board"}>
                    {row.hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </Button>
                )}
              </div>
            );
          })}
        </div>

        <label className="flex items-start gap-2 rounded-lg border p-2.5 text-sm">
          <Checkbox className="mt-0.5" checked={requireProof} onCheckedChange={(v) => setRequireProof(v === true)} />
          <span>
            Require proof approval
            <span className="block text-xs text-muted-foreground">A job can't move past design until the customer has approved its proof. Untick to move jobs freely.</span>
          </span>
        </label>

        <p className="text-xs text-muted-foreground">
          Standard steps can be removed from the board but not deleted; one that still holds jobs stays visible until they are moved. Jobs in a deleted stage go back to the step it counts as.
        </p>

        <div className="flex flex-wrap items-center gap-2">
          <Button type="button" variant="outline" size="sm" className="gap-1.5" onClick={add} disabled={rows.length >= MAX_STAGES}>
            <Plus className="h-4 w-4" /> Add stage
          </Button>
          <Button type="button" variant="ghost" size="sm" className="gap-1.5" onClick={() => { setRows(mergeStages().map(toSetting)); setPreLabel(""); setPreHidden(false); }}>
            <RotateCcw className="h-3.5 w-3.5" /> Restore standard board
          </Button>
          <span className="flex-1" />
          <Button variant="outline" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button onClick={save} disabled={saving || unnamed}>{saving ? "Saving…" : "Save"}</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
