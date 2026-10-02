import { useMemo } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useConnectionsByName, invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useConfirm } from "@/hooks/alert";
import { request } from "@/lib/request";
import type { CleanupStats, CleanupResult } from "@/lib/metadata/store";
import { useCleanupParams, type ActiveScope, type CleanupParams } from "./cleanup-params";

function countSelected(params: CleanupParams, activeScope: ActiveScope): number {
  const flags =
    activeScope === "connection"
      ? [
          params.labels,
          params.tags,
          params.preferences,
          params.overrides,
          params.virtualFks,
          params.savedViews,
          params.comments,
          params.teamGrants,
        ]
      : [params.userPrefs, params.dashboardPins, params.savedViews, params.comments, params.orphanTags];
  return flags.filter(Boolean).length;
}

function buildPayload(params: CleanupParams, activeScope: ActiveScope) {
  if (activeScope === "connection") {
    return {
      scope: "connection",
      connectionIds: params.connection,
      target: params.target,
      labels: params.labels,
      tags: params.tags,
      preferences: params.preferences,
      overrides: params.overrides,
      virtualFks: params.virtualFks,
      savedViews: params.savedViews,
      comments: params.comments,
      teamGrants: params.teamGrants,
    };
  }
  return {
    scope: "global",
    target: params.target,
    userPrefs: params.userPrefs,
    dashboardPins: params.dashboardPins,
    savedViews: params.savedViews,
    comments: params.comments,
    orphanTags: params.orphanTags,
  };
}

function confirmCopy(params: CleanupParams, activeScope: ActiveScope) {
  const count = params.connection.length;
  if (activeScope === "global") {
    return {
      title: `Run cleanup for ${params.target === "currentUser" ? "your user preferences" : "workspace-wide preferences"}?`,
      description: "This will reset all selected preferences and views in Lizard. Database tables and connections remain unaffected.",
      confirmLabel: "Run cleanup",
    };
  }
  return {
    title: count === 1 ? `Reset customizations for "${params.connection[0]}"?` : `Reset customizations for ${count} selected connections?`,
    description: `This will delete selected labels, overrides, tags, and preferences for ${
      count === 1 ? `"${params.connection[0]}"` : `${count} connections`
    } from Lizard's metadata store, restoring them to a brand-new state. Your database tables and data are never modified.`,
    confirmLabel: count === 1 ? "Reset connection" : "Reset connections",
  };
}

export function useCleanup() {
  const qc = useQueryClient();
  const [params, setParams] = useCleanupParams();

  const connLookup = useConnectionsByName(params.connection);
  const selectedConnections = useMemo(
    () => params.connection.flatMap((name) => connLookup.get(name) ?? []),
    [params.connection, connLookup],
  );

  const isConnectionScope = params.scope === "connection" || (params.connection.length > 0 && params.scope !== "global");
  const activeScope = isConnectionScope ? "connection" : "global";

  const { data: stats, refetch: refetchStats } = useQuery<CleanupStats>({
    queryKey: ["cleanup-stats", activeScope === "connection" ? params.connection : []],
    queryFn: ({ signal }) =>
      request<CleanupStats>("/api/settings/cleanup", {
        params: activeScope === "connection" && params.connection.length > 0 ? { connection: params.connection } : {},
        signal,
      }),
  });

  const confirmClean = useConfirm({ destructive: true, confirmLabel: "Clean and reset" });

  const cleanupMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      request<CleanupResult>("/api/settings/cleanup", { method: "POST", body: JSON.stringify(payload) }),
    onSuccess: (data) => {
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["cleanup-stats"] });
      refetchStats();
      const count = data.totalCount;
      toast.success(
        count > 0 ? `Cleanup complete: ${count} customized item${count === 1 ? "" : "s"} cleaned.` : "Cleanup completed successfully.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to execute cleanup.");
    },
  });

  const selectedItemsCount = useMemo(() => countSelected(params, activeScope), [params, activeScope]);

  const toggleAll = (checked: boolean) => {
    if (activeScope === "connection") {
      setParams({
        labels: checked,
        tags: checked,
        preferences: checked,
        overrides: checked,
        virtualFks: checked,
        savedViews: checked,
        comments: checked,
        teamGrants: checked,
      });
      return;
    }
    setParams({
      userPrefs: checked,
      dashboardPins: checked,
      savedViews: checked,
      comments: checked,
      orphanTags: checked,
    });
  };

  const runClean = async () => {
    if (activeScope === "connection" && params.connection.length === 0) {
      toast.error("Please select at least one connection to clean.");
      return;
    }
    if (selectedItemsCount === 0) {
      toast.error("Please select at least one item to clean.");
      return;
    }
    const { title, description, confirmLabel } = confirmCopy(params, activeScope);
    const confirmed = await confirmClean(title, { description, confirmLabel });
    if (!confirmed) return;
    cleanupMutation.mutate(buildPayload(params, activeScope));
  };

  return {
    params,
    setParams,
    activeScope,
    selectedConnections,
    stats,
    selectedItemsCount,
    pending: cleanupMutation.isPending,
    toggleAll,
    runClean,
  } as const;
}
