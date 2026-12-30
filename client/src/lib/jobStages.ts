/**
 * The business's own version of the production board: stage names, colours,
 * order, hidden stages and extra stages (backend/src/utils/jobStages.js).
 *
 * Every stage sits on a built-in job status. An extra stage shares that status
 * and is told apart by the job's `boardStage`.
 */
import { PRE_PRODUCTION_STAGE, STAGES, type JobStatus, type Stage } from "@/lib/printWorkflow";

export interface StageSetting {
  key: string;
  base: string;
  label: string;
  color: string;
  hidden: boolean;
}

export interface JobStageConfig {
  stages: StageSetting[];
  preProductionLabel: string;
  /** The grouped enquiry-and-quote column is left off the shop-floor view. */
  preProductionHidden: boolean;
  /** Jobs need a customer-approved proof before moving past design. */
  requireProofApproval: boolean;
}

export interface BoardStage extends Stage {
  /** Column identity: the status for a built-in stage, its own key for an added one. */
  key: string;
  custom: boolean;
  hidden: boolean;
}

const BUILT_IN = new Map<string, Stage>(STAGES.map((s) => [s.status, s]));

/** The saved stages in their saved order, with any built-in stage they leave out put back in place. */
export function mergeStages(saved: StageSetting[] = []): BoardStage[] {
  const merged: BoardStage[] = [];
  for (const item of saved) {
    const base = BUILT_IN.get(item.base);
    if (!base) continue;
    const custom = item.key !== item.base;
    merged.push({
      ...base,
      key: item.key,
      custom,
      hidden: !custom && item.hidden,
      color: item.color || undefined,
      label: item.label || base.label,
      short: item.label || base.short,
      description: custom ? item.label : base.description,
    });
  }
  STAGES.forEach((s, i) => {
    if (merged.some((m) => m.key === s.status)) return;
    const previous = merged.findIndex((m) => m.key === STAGES[i - 1]?.status);
    merged.splice(i === 0 ? 0 : previous < 0 ? merged.length : previous + 1, 0, { ...s, key: s.status, custom: false, hidden: false });
  });
  return merged;
}

export const preProductionStage = (label?: string): BoardStage => ({
  ...PRE_PRODUCTION_STAGE,
  label: label || PRE_PRODUCTION_STAGE.label,
  key: PRE_PRODUCTION_STAGE.status,
  custom: false,
  hidden: false,
});

/** The column a job belongs in. A stage that was deleted or re-pointed drops the job back to its status. */
export const stageKeyOf = (job: { status: string; boardStage?: string }, stages: BoardStage[]): string =>
  stages.some((s) => s.custom && s.key === job.boardStage && s.status === (job.status as JobStatus))
    ? (job.boardStage as string)
    : job.status;

export const MAX_STAGES = 30;

/** A board stage as it is saved: built-in names are stored only when changed. */
export const toSetting = (s: BoardStage): StageSetting => ({
  key: s.key,
  base: s.status,
  label: !s.custom && s.label === BUILT_IN.get(s.status)?.label ? "" : s.label,
  color: s.color || "",
  hidden: s.hidden,
});

export const newStage = (base: string, label: string): StageSetting => ({
  key: `c_${Math.random().toString(36).slice(2, 10).padEnd(8, "0")}`,
  base,
  label,
  color: "",
  hidden: false,
});
