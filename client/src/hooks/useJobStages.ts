import { useCallback, useMemo } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/contexts/AuthContext";
import apiClient from "@/lib/apiClient";
import { mergeStages, type JobStageConfig } from "@/lib/jobStages";
import { getStage as getBuiltInStage } from "@/lib/printWorkflow";

/** The business's board stages, so every screen calls a stage by the same name. Built-in names until loaded. */
export function useJobStages() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  // Per login, so switching accounts never shows another business's names.
  const queryKey = useMemo(() => ["job-stages", user?.id], [user?.id]);
  const { data } = useQuery({ queryKey, queryFn: () => apiClient.getJobStages(), enabled: !!user, staleTime: 60_000 });

  const stages = useMemo(() => mergeStages(data?.stages), [data]);
  /** One entry per job status (no added stages), for status pickers and counts. */
  const statusStages = useMemo(() => stages.filter((s) => !s.custom), [stages]);
  const getStage = useCallback(
    (status?: string) => statusStages.find((s) => s.status === status) || getBuiltInStage(status),
    [statusStages]
  );

  const save = async (config: JobStageConfig) => {
    queryClient.setQueryData(queryKey, await apiClient.saveJobStages(config));
  };

  return {
    stages,
    statusStages,
    getStage,
    preProductionLabel: data?.preProductionLabel || "",
    preProductionHidden: !!data?.preProductionHidden,
    save,
  };
}
