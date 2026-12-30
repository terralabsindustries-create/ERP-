import { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { format } from "date-fns";
import {
  ArrowRight,
  CircleAlert,
  GripVertical,
  MoreHorizontal,
  Plus,
  RefreshCw,
  Search,
  Settings2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { PageHeader } from "@/components/layout/PageHeader";
import { useAuth } from "@/contexts/AuthContext";
import { useToast } from "@/hooks/use-toast";
import { ProofGatePanel, type ProofGateState } from "@/components/jobs/ProofGatePanel";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import apiClient, { type JobBoard } from "@/lib/apiClient";
import { ErrorState, StaleDataBanner } from "@/components/common/LoadState";
import { cn } from "@/lib/utils";
import {
  dueState,
  PHASES,
  PRE_PRODUCTION_COLUMN,
  PRE_PRODUCTION_STATUSES,
  PRIORITY_STYLES,
  SHOP_FLOOR_STATUSES,
  type Phase,
} from "@/lib/printWorkflow";
import { preProductionStage, stageKeyOf, toSetting, type BoardStage } from "@/lib/jobStages";
import { StageActions, StageEditDialog, type StageEdit } from "@/components/production/StageActions";
import { useJobStages } from "@/hooks/useJobStages";
import { CustomizeStagesDialog } from "@/components/production/CustomizeStagesDialog";

type View = "floor" | "all";

/** Each column carries its phase's process ink as a 2px cap. */
const PHASE_CAP: Record<Phase, string> = {
  sales: "border-t-phase-sales",
  prepress: "border-t-phase-prepress",
  press: "border-t-phase-press",
  postpress: "border-t-phase-postpress",
  dispatch: "border-t-phase-dispatch",
};

const jobId = (job: any) => job._id || job.id;

export default function ProductionBoard() {
  const [searchParams] = useSearchParams();
  const focusStage = searchParams.get("stage");
  const navigate = useNavigate();
  const { hasPermission, user } = useAuth();
  // Mirrors backend/src/utils/jobAccess.js: a designer is shown the job tickets they created.
  const ownJobsOnly = user?.role === "designer" && !user?.canViewAllData;
  const { toast } = useToast();
  const canMove = hasPermission("Jobs: Change Status");
  const canCustomize = hasPermission("Settings: Edit");
  const { stages, getStage, preProductionLabel, preProductionHidden, requireProofApproval, needsProof, save: saveStages } = useJobStages();
  const [customizing, setCustomizing] = useState(false);
  const [stageEdit, setStageEdit] = useState<StageEdit | null>(null);

  const [jobs, setJobs] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [priority, setPriority] = useState("all");
  const [view, setView] = useState<View>(() =>
    focusStage && !SHOP_FLOOR_STATUSES.includes(focusStage as any) ? "all" : "floor"
  );
  const [dragOver, setDragOver] = useState<string | null>(null);
  const draggedId = useRef<string | null>(null);
  const columnRefs = useRef<Record<string, HTMLDivElement | null>>({});

  // Totals come from the server (utils/jobMetrics.js), the same numbers the
  // dashboard shows; a failed refresh keeps the cards and says so.
  const [totals, setTotals] = useState<JobBoard["totals"] | null>(null);
  const [loadError, setLoadError] = useState<unknown>(null);
  const [loadedAt, setLoadedAt] = useState<number | undefined>(undefined);
  const [truncated, setTruncated] = useState(false);
  const inFlight = useRef(false);

  const fetchJobs = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    try {
      const board = await apiClient.getJobBoard();
      setJobs(board.jobs || []);
      setTotals(board.totals);
      setTruncated(!!board.truncated);
      setLoadError(null);
      setLoadedAt(Date.now());
    } catch (error) {
      console.error("Error fetching jobs:", error);
      setLoadError(error);
    } finally {
      inFlight.current = false;
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchJobs();
    const interval = setInterval(() => document.visibilityState !== "hidden" && fetchJobs(), 60000);
    return () => clearInterval(interval);
  }, []);

  // Bring the stage linked from the dashboard into view.
  useEffect(() => {
    if (!loading && focusStage) {
      columnRefs.current[focusStage]?.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
    }
  }, [loading, focusStage, view]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return jobs.filter((job) => {
      if (priority !== "all" && job.priority !== priority) return false;
      if (!term) return true;
      return [job.title, job.customerId?.name, job.customerName, job.customerId?.company, job.printSpecs?.paperType]
        .filter(Boolean)
        .some((v: string) => v.toLowerCase().includes(term));
    });
  }, [jobs, search, priority]);

  const byStage = useMemo(() => {
    const map: Record<string, any[]> = {};
    for (const s of stages) map[s.key] = [];
    for (const job of filtered) map[stageKeyOf(job, stages)]?.push(job);
    const rank = { urgent: 0, high: 1, medium: 2, low: 3 } as Record<string, number>;
    for (const key of Object.keys(map)) {
      map[key].sort((a, b) => {
        const pa = rank[a.priority] ?? 2;
        const pb = rank[b.priority] ?? 2;
        if (pa !== pb) return pa - pb;
        const da = a.dueDate ? new Date(a.dueDate).getTime() : Infinity;
        const db = b.dueDate ? new Date(b.dueDate).getTime() : Infinity;
        return da - db;
      });
    }
    // Delivered work piles up forever; the board only needs the latest.
    map.delivered = map.delivered.slice(0, 15);
    // Enquiries and quotes stay visible on the shop-floor view in one column.
    map[PRE_PRODUCTION_COLUMN] = stages.filter((s) => !s.custom && PRE_PRODUCTION_STATUSES.includes(s.status)).flatMap((s) => map[s.key]);
    return map;
  }, [filtered, stages]);

  // A stage removed from the board stays while it still holds jobs, so none disappear.
  const columns: BoardStage[] = useMemo(() => {
    const shown = stages.filter((s) => !s.hidden || byStage[s.key].length > 0);
    if (view !== "floor") return shown;
    // Added enquiry-stage columns stand on their own; the two standard ones are grouped.
    const floor = shown.filter((s) => SHOP_FLOOR_STATUSES.includes(s.status) || (s.custom && PRE_PRODUCTION_STATUSES.includes(s.status)));
    return preProductionHidden ? floor : [preProductionStage(preProductionLabel), ...floor];
  }, [view, stages, byStage, preProductionLabel, preProductionHidden]);

  /** The stage after the job's own, in the board's order. */
  const nextStageFor = (job: any): BoardStage | null => {
    const i = stages.findIndex((s) => s.key === stageKeyOf(job, stages));
    return i < 0 ? null : stages.slice(i + 1).find((s) => !s.hidden) || null;
  };

  const openCount = totals?.open ?? 0;
  const overdue = totals?.overdue ?? 0;
  const dueToday = totals?.dueToday ?? 0;
  const rush = totals?.rush ?? 0;

  // A move into Proof Approved (or later) from before it shows the proof check first.
  const [gateMove, setGateMove] = useState<{ job: any; stage: BoardStage } | null>(null);
  const [gateState, setGateState] = useState<ProofGateState>({ ready: false });
  const [gateBusy, setGateBusy] = useState(false);
  const confirmGateMove = async () => {
    if (!gateMove) return;
    setGateBusy(true);
    try {
      const { job, stage } = gateMove;
      await apiClient.updateJobStatus(jobId(job), stage.status, `Moved to ${stage.label} on the production board`, gateState.exemption, stage.custom ? stage.key : "");
      toast({ title: "Job moved", description: `${job.title} → ${stage.label}` });
      setGateMove(null);
      fetchJobs();
    } catch (error: any) {
      toast({ title: error?.code === "PROOF_APPROVAL_REQUIRED" ? "Proof approval required" : "Could not move job", description: error?.message || "Please try again.", variant: "destructive" });
    } finally { setGateBusy(false); }
  };

  /** `target` is null to cancel the job. */
  const moveJob = async (job: any, target: BoardStage | null) => {
    const status = target ? target.status : "cancelled";
    const boardStage = target?.custom ? target.key : "";
    const label = target ? target.label : "Cancelled";
    if (!canMove || (target ? stageKeyOf(job, stages) === target.key : job.status === status)) return;
    if (target && needsProof(job.status, status)) { setGateState({ ready: false }); setGateMove({ job, stage: target }); return; }
    const previous = { status: job.status, boardStage: job.boardStage };
    setJobs((list) => list.map((j) => (jobId(j) === jobId(job) ? { ...j, status, boardStage } : j)));
    try {
      await apiClient.updateJobStatus(jobId(job), status, `Moved to ${label} on the production board`, undefined, boardStage);
      toast({ title: "Job moved", description: `${job.title} → ${label}` });
      fetchJobs(); // stage totals follow the move
    } catch (error: any) {
      setJobs((list) => list.map((j) => (jobId(j) === jobId(job) ? { ...j, ...previous } : j)));
      toast({
        title: "Could not move job",
        description: error?.message || "Please try again.",
        variant: "destructive",
      });
    }
  };

  const onDrop = (stage: BoardStage) => {
    setDragOver(null);
    // Pre-production groups two stages; move a card there with its menu instead.
    if (stage.key === PRE_PRODUCTION_COLUMN) return;
    const id = draggedId.current;
    draggedId.current = null;
    const job = jobs.find((j) => jobId(j) === id);
    if (job) moveJob(job, stage);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="space-y-4 px-4 pb-3 pt-5 sm:px-6 md:pb-4 md:pt-6">
        <PageHeader
          eyebrow="Production"
          title="Production Board"
          description={
            `${ownJobsOnly ? "Your job tickets by stage." : "Every job ticket by stage."}${canMove ? " Drag a card, or use its arrow, to move it along." : ""}`
          }
          actions={
            <>
              {canCustomize && (
                <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setCustomizing(true)}>
                  <Settings2 className="h-3.5 w-3.5" />
                  Customise stages
                </Button>
              )}
              <Button variant="outline" size="sm" className="gap-1.5" onClick={() => { setLoading(true); fetchJobs(); }}>
                <RefreshCw className={cn("h-3.5 w-3.5", loading && "animate-spin")} />
                Refresh
              </Button>
              {hasPermission("Jobs: Create & Edit") && (
                <Button size="sm" className="gap-1.5" onClick={() => navigate("/jobs?new=1")}>
                  <Plus className="h-4 w-4" />
                  New Job Ticket
                </Button>
              )}
            </>
          }
        />

        <div className="flex flex-wrap items-center gap-2">
          <div className="inline-flex rounded-[9px] bg-muted p-[3px]">
            {([
              ["floor", "Shop floor"],
              ["all", "All stages"],
            ] as [View, string][]).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setView(key)}
                className={cn(
                  "rounded-[7px] px-3 py-1 text-[13px] font-medium transition-[color,background-color,box-shadow] duration-200",
                  view === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <div className="relative w-full max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              placeholder="Filter by job, customer or paper…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-8 pl-9"
            />
          </div>

          <Select value={priority} onValueChange={setPriority}>
            <SelectTrigger className="h-8 w-[140px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All priorities</SelectItem>
              <SelectItem value="urgent">Urgent</SelectItem>
              <SelectItem value="high">High</SelectItem>
              <SelectItem value="medium">Medium</SelectItem>
              <SelectItem value="low">Low</SelectItem>
            </SelectContent>
          </Select>

          <div className="ml-auto flex flex-wrap items-center gap-2 text-xs">
            <span className="rounded-md border bg-card px-2 py-1 text-muted-foreground">
              <span className="num font-semibold text-foreground">{openCount}</span> open
            </span>
            <span className="rounded-md border border-amber/50 bg-warning-soft px-2 py-1 text-warning-strong">
              <span className="num font-semibold">{rush}</span> urgent
            </span>
            <span className="rounded-md border border-phase-press/25 bg-phase-press/10 px-2 py-1 font-semibold text-phase-press-text">
              <span className="num font-semibold">{dueToday}</span> due today
            </span>
            <span className={cn("rounded-md border px-2 py-1", overdue ? "border-destructive bg-destructive text-destructive-foreground" : "bg-card text-muted-foreground")}>
              <span className="num font-semibold">{overdue}</span> overdue
            </span>
          </div>
        </div>
      </div>

      {loadError && loadedAt !== undefined && (
        <div className="px-4 pb-3 md:px-6">
          <StaleDataBanner error={loadError} onRetry={fetchJobs} retrying={loading} updatedAt={loadedAt} />
        </div>
      )}
      {truncated && (
        <p className="px-4 pb-3 text-xs text-muted-foreground md:px-6">Showing the 2,000 open jobs due soonest. Stage totals count every job.</p>
      )}
      {loadError && loadedAt === undefined ? (
        <ErrorState error={loadError} what="the production board" onRetry={fetchJobs} retrying={loading} />
      ) : (
      /* The board */
      <div className="min-h-0 flex-1 overflow-x-auto px-4 pb-4 md:px-6 md:pb-6">
        <div className="flex h-full min-h-[420px] gap-3">
          {columns.map((stage, i) => {
            const items = byStage[stage.key] || [];
            const firstOfPhase = i === 0 || columns[i - 1].phase !== stage.phase;
            return (
              <div
                key={stage.key}
                ref={(el) => (columnRefs.current[stage.key] = el)}
                onDragOver={(e) => {
                  if (!canMove || stage.key === PRE_PRODUCTION_COLUMN) return;
                  e.preventDefault();
                  setDragOver(stage.key);
                }}
                onDragLeave={() => setDragOver((s) => (s === stage.key ? null : s))}
                onDrop={() => onDrop(stage)}
                className={cn(
                  "flex w-[280px] shrink-0 flex-col rounded-xl border border-t-2 bg-muted/50 transition-colors duration-200",
                  PHASE_CAP[stage.phase],
                  dragOver === stage.key && "border-primary/50 bg-primary/5",
                  focusStage === stage.key && "ring-2 ring-primary/30"
                )}
                style={stage.color ? { borderTopColor: stage.color } : undefined}
              >
                <div className="px-3 pb-2 pt-3">
                  <div className={cn("mb-1 h-3.5 font-mono text-[10px] font-semibold uppercase tracking-[0.1em]", PHASES[stage.phase].className)}>
                    {firstOfPhase ? PHASES[stage.phase].label : ""}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className={cn("h-2 w-2 shrink-0 rounded-full", !stage.color && stage.dot)} style={{ backgroundColor: stage.color }} />
                    <span className="truncate text-[13px] font-semibold" title={stage.label}>{stage.label}</span>
                    <span className="num ml-auto rounded-md bg-card px-1.5 py-0.5 font-mono text-xs font-medium text-muted-foreground shadow-sm">
                      {items.length}
                    </span>
                    {canCustomize && (
                      <StageActions
                        stage={stage}
                        onEdit={(action) => setStageEdit({ action, stage, jobCount: items.length })}
                      />
                    )}
                  </div>
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto px-2 pb-2">
                  {loading && jobs.length === 0 ? (
                    [0, 1].map((n) => <div key={n} className="skeleton h-24 rounded-lg" />)
                  ) : items.length === 0 ? (
                    <div className="rounded-lg border border-dashed border-border/80 px-3 py-6 text-center text-xs text-muted-foreground">
                      {canMove && stage.key !== PRE_PRODUCTION_COLUMN ? "Drop a job here" : "No jobs"}
                    </div>
                  ) : (
                    items.map((job) => (
                      <JobCard
                        key={jobId(job)}
                        job={job}
                        canMove={canMove}
                        stages={stages}
                        stageKey={stageKeyOf(job, stages)}
                        next={nextStageFor(job)}
                        statusLabel={getStage(job.status)}
                        onDragStart={() => (draggedId.current = jobId(job))}
                        onMove={(target) => moveJob(job, target)}
                      />
                    ))
                  )}
                </div>
              </div>
            );
          })}
          {canCustomize && (
            <button
              type="button"
              onClick={() => setStageEdit({ action: "add" })}
              className="flex w-[200px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-dashed text-[13px] font-medium text-muted-foreground transition-colors duration-200 hover:border-primary hover:text-primary"
            >
              <Plus className="h-4 w-4" /> Add stage
            </button>
          )}
        </div>
      </div>
      )}
      <Dialog open={!!gateMove} onOpenChange={(o) => !o && !gateBusy && setGateMove(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Move to {gateMove?.stage.label}?</DialogTitle>
            <DialogDescription>{gateMove?.job?.title}</DialogDescription>
          </DialogHeader>
          {gateMove && <ProofGatePanel jobId={jobId(gateMove.job)} onChange={setGateState} />}
          <div className="flex justify-end gap-2">
            <Button variant="outline" onClick={() => setGateMove(null)} disabled={gateBusy}>Cancel</Button>
            <Button onClick={confirmGateMove} disabled={gateBusy || !gateState.ready}>{gateBusy ? "Moving…" : "Move job"}</Button>
          </div>
        </DialogContent>
      </Dialog>
      {customizing && (
        <CustomizeStagesDialog stages={stages} preProductionLabel={preProductionLabel} preProductionHidden={preProductionHidden} requireProofApproval={requireProofApproval} onSave={saveStages} onClose={() => setCustomizing(false)} />
      )}
      {stageEdit && (
        <StageEditDialog
          edit={stageEdit}
          config={{ stages: stages.map(toSetting), preProductionLabel, preProductionHidden, requireProofApproval }}
          onSave={saveStages}
          onClose={() => setStageEdit(null)}
        />
      )}
    </div>
  );
}

function JobCard({
  job,
  canMove,
  onDragStart,
  onMove,
  stages,
  stageKey,
  next,
  statusLabel,
}: {
  job: any;
  canMove: boolean;
  onDragStart: () => void;
  onMove: (target: BoardStage | null) => void;
  stages: BoardStage[];
  stageKey: string;
  next: BoardStage | null;
  /** The standard stage for the job's status, under the business's name for it. */
  statusLabel: { label: string; dot: string };
}) {
  const due = dueState(job.dueDate, job.status);
  const pr = PRIORITY_STYLES[job.priority] || PRIORITY_STYLES.medium;
  const specs = [
    job.printSpecs?.quantity > 1 ? `${Number(job.printSpecs.quantity).toLocaleString("en-IN")} pcs` : null,
    job.printSpecs?.printSize,
    job.printSpecs?.paperType ? `${job.printSpecs.paperType}${job.printSpecs.gsm ? ` ${job.printSpecs.gsm}gsm` : ""}` : null,
    job.printSpecs?.lamination ? `${job.printSpecs.lamination} lamination` : null,
    job.printSpecs?.lines?.length > 1 ? `${job.printSpecs.lines.length} lines` : null,
  ].filter(Boolean);

  return (
    <div
      draggable={canMove}
      onDragStart={(e) => {
        e.dataTransfer.effectAllowed = "move";
        onDragStart();
      }}
      className={cn(
        "group relative overflow-hidden rounded-lg border bg-card p-3 pl-3.5 shadow-card transition-shadow duration-200 hover:shadow-elevated",
        job.priority === "urgent" && "border-amber shadow-rush hover:shadow-rush",
        canMove && "cursor-grab active:cursor-grabbing"
      )}
    >
      <span className={cn("absolute inset-y-0 left-0 w-[3px]", pr.bar)} aria-hidden />

      <div className="flex items-start gap-1.5">
        <div className="min-w-0 flex-1">
          <div className="line-clamp-2 text-[13px] font-medium leading-snug">{job.title}</div>
          <div className="mt-0.5 truncate text-xs text-muted-foreground">
            {job.customerId?.name || job.customerName || "Walk-in customer"}
          </div>
        </div>
        {canMove && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                className="-mr-1 -mt-1 rounded p-1 text-muted-foreground opacity-60 transition-[opacity,background-color] duration-200 hover:bg-primary/[0.07] hover:opacity-100"
                aria-label="Move job"
              >
                <MoreHorizontal className="h-4 w-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="max-h-80 w-52 overflow-y-auto">
              <DropdownMenuLabel className="text-xs text-muted-foreground">Move to stage</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {stages.filter((s) => !s.hidden).map((s) => (
                <DropdownMenuItem
                  key={s.key}
                  disabled={s.key === stageKey}
                  onClick={() => onMove(s)}
                  className="gap-2 text-[13px]"
                >
                  <span className={cn("h-1.5 w-1.5 rounded-full", !s.color && s.dot)} style={{ backgroundColor: s.color }} />
                  {s.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => onMove(null)} className="text-[13px] text-destructive focus:text-destructive">
                Cancel job
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>

      {PRE_PRODUCTION_STATUSES.includes(job.status) && (
        <div className="mt-1.5 inline-flex items-center gap-1 rounded border px-1.5 py-px text-[10.5px] font-medium text-phase-sales-text">
          <span className={cn("h-1.5 w-1.5 rounded-full", statusLabel.dot)} />
          {statusLabel.label}
        </div>
      )}

      {specs.length > 0 && (
        <div className="mt-2 truncate rounded bg-muted px-1.5 py-1 font-mono text-[10.5px] text-muted-foreground">
          {specs.join(" · ")}
        </div>
      )}

      <div className="mt-2.5 flex items-center gap-1.5">
        {job.priority === "urgent" || job.priority === "high" ? (
          <span className={cn("rounded border px-1.5 py-px text-[10.5px] font-medium", pr.className)}>{pr.label}</span>
        ) : null}
        {job.dueDate && (
          <span
            className={cn(
              "inline-flex items-center gap-1 rounded px-1.5 py-px text-[10.5px] font-medium",
              due === "overdue" ? "bg-destructive-soft text-destructive-strong" : due === "today" ? "font-semibold text-phase-press-text" : "text-muted-foreground"
            )}
          >
            {due === "overdue" && <CircleAlert className="h-3 w-3" />}
            {due === "today" ? "Due today" : `Due ${format(new Date(job.dueDate), "d MMM")}`}
          </span>
        )}
        <span className="flex-1" />
        {canMove && <GripVertical className="h-3.5 w-3.5 text-muted-foreground/40" />}
        {canMove && next && (
          <button
            type="button"
            onClick={() => onMove(next)}
            className="inline-flex items-center gap-1 rounded-md border bg-card px-1.5 py-0.5 text-[10.5px] font-medium text-muted-foreground transition-colors duration-200 hover:border-primary hover:text-primary"
            title={`Move to ${next.label}`}
          >
            {next.short} <ArrowRight className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
}
