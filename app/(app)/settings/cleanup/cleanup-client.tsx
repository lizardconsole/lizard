"use client";

import { useMemo } from "react";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import {
  Eraser,
  Sparkles,
  Database,
  Tag,
  Sliders,
  FileSpreadsheet,
  Link2,
  Bookmark,
  MessageSquare,
  Users,
  Pin,
  CheckCheck,
  RotateCcw,
  AlertTriangle,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName, invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useConfirm } from "@/hooks/alert";
import { createQuerySchema } from "@/hooks/use-query-schema";
import { request } from "@/lib/request";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { tagChipStyle } from "@/lib/data/tag-colors";
import type { CleanupStats, CleanupResult } from "@/lib/metadata/store";

const useCleanupParams = createQuerySchema({
  scope: z.enum(["global", "connection"]).default("global"),
  connection: z.array(z.string()).default([]),
  target: z.enum(["currentUser", "allUsers"]).default("currentUser"),
  labels: z.coerce.boolean().default(true),
  tags: z.coerce.boolean().default(true),
  preferences: z.coerce.boolean().default(true),
  overrides: z.coerce.boolean().default(true),
  virtualFks: z.coerce.boolean().default(true),
  savedViews: z.coerce.boolean().default(true),
  comments: z.coerce.boolean().default(true),
  teamGrants: z.coerce.boolean().default(false),
  userPrefs: z.coerce.boolean().default(true),
  dashboardPins: z.coerce.boolean().default(true),
  orphanTags: z.coerce.boolean().default(true),
});

interface SwitchItemProps {
  id: string;
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  description: string;
  countBadge?: React.ReactNode;
  checked: boolean;
  onCheckedChange: (checked: boolean) => void;
  disabled?: boolean;
}

function SwitchItem({
  id,
  icon: Icon,
  title,
  description,
  countBadge,
  checked,
  onCheckedChange,
  disabled,
}: SwitchItemProps) {
  return (
    <div
      className={`flex items-start justify-between gap-4 p-3.5 rounded-lg border transition-all ${
        checked ? "bg-muted/40 border-primary/20" : "bg-card border-border/60 hover:border-border"
      } ${disabled ? "opacity-50 cursor-not-allowed" : ""}`}
    >
      <div className="flex items-start gap-3 min-w-0">
        <div
          className={`shrink-0 p-2 rounded-md border mt-0.5 ${
            checked ? "bg-primary/10 text-primary border-primary/20" : "bg-muted text-muted-foreground border-border/80"
          }`}
        >
          <Icon className="size-4" />
        </div>
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <label
              htmlFor={id}
              className="text-[13.5px] font-medium leading-none cursor-pointer"
              style={{ color: "var(--foreground)" }}
            >
              {title}
            </label>
            {countBadge}
          </div>
          <p className="text-[12.5px] leading-relaxed" style={{ color: "var(--muted-foreground)" }}>
            {description}
          </p>
        </div>
      </div>
      <div className="pt-0.5 shrink-0">
        <Switch id={id} checked={checked} onCheckedChange={onCheckedChange} disabled={disabled} />
      </div>
    </div>
  );
}

export function CleanupClient() {
  const qc = useQueryClient();
  const [params, setParams] = useCleanupParams();

  const connLookup = useConnectionsByName(params.connection);
  const selectedConnections = useMemo(() => {
    return params.connection.map((name) => connLookup.get(name)).filter(Boolean);
  }, [params.connection, connLookup]);

  // Fetch stats for live item counters
  const isConnectionScope =
    params.scope === "connection" || (params.connection.length > 0 && params.scope !== "global");
  const activeScope = isConnectionScope ? "connection" : "global";

  const { data: stats, refetch: refetchStats } = useQuery<CleanupStats>({
    queryKey: ["cleanup-stats", activeScope === "connection" ? params.connection : []],
    queryFn: ({ signal }) =>
      request<CleanupStats>("/api/settings/cleanup", {
        params: activeScope === "connection" && params.connection.length > 0 ? { connection: params.connection } : {},
        signal,
      }),
  });

  const confirmClean = useConfirm({
    destructive: true,
    confirmLabel: "Clean and reset",
  });

  // Cleanup mutation
  const cleanupMutation = useMutation({
    mutationFn: (payload: Record<string, unknown>) =>
      request<CleanupResult>("/api/settings/cleanup", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    onSuccess: (data) => {
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
      qc.invalidateQueries({ queryKey: ["cleanup-stats"] });
      refetchStats();

      const count = data.totalCount;
      toast.success(
        count > 0
          ? `Cleanup complete: ${count} customized item${count === 1 ? "" : "s"} cleaned.`
          : "Cleanup completed successfully.",
      );
    },
    onError: (err) => {
      toast.error(err instanceof Error ? err.message : "Failed to execute cleanup.");
    },
  });

  // Quick toggle all switches
  const handleToggleAll = (checked: boolean) => {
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
    } else {
      setParams({
        userPrefs: checked,
        dashboardPins: checked,
        savedViews: checked,
        comments: checked,
        orphanTags: checked,
      });
    }
  };

  const handleScopePickerChange = (next: string[]) => {
    setParams({ connection: next, scope: "connection" });
  };

  // Compute selected count
  const selectedItemsCount = useMemo(() => {
    if (activeScope === "connection") {
      return [
        params.labels,
        params.tags,
        params.preferences,
        params.overrides,
        params.virtualFks,
        params.savedViews,
        params.comments,
        params.teamGrants,
      ].filter(Boolean).length;
    }
    return [params.userPrefs, params.dashboardPins, params.savedViews, params.comments, params.orphanTags].filter(
      Boolean,
    ).length;
  }, [activeScope, params]);

  const handleRunClean = async () => {
    if (activeScope === "connection" && params.connection.length === 0) {
      toast.error("Please select at least one connection to clean.");
      return;
    }

    if (selectedItemsCount === 0) {
      toast.error("Please select at least one item to clean.");
      return;
    }

    const connCount = params.connection.length;
    const scopeTitle =
      activeScope === "connection"
        ? connCount === 1
          ? `Reset customizations for "${params.connection[0]}"?`
          : `Reset customizations for ${connCount} selected connections?`
        : `Run cleanup for ${params.target === "currentUser" ? "your user preferences" : "workspace-wide preferences"}?`;

    const descriptionText =
      activeScope === "connection"
        ? `This will delete selected labels, overrides, tags, and preferences for ${
            connCount === 1 ? `"${params.connection[0]}"` : `${connCount} connections`
          } from Lizard's metadata store, restoring them to a brand-new state. Your database tables and data are never modified.`
        : "This will reset all selected preferences and views in Lizard. Database tables and connections remain unaffected.";

    const confirmed = await confirmClean(scopeTitle, {
      description: descriptionText,
      confirmLabel:
        activeScope === "connection" ? (connCount === 1 ? "Reset connection" : "Reset connections") : "Run cleanup",
    });

    if (!confirmed) return;

    if (activeScope === "connection") {
      cleanupMutation.mutate({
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
      });
    } else {
      cleanupMutation.mutate({
        scope: "global",
        target: params.target,
        userPrefs: params.userPrefs,
        dashboardPins: params.dashboardPins,
        savedViews: params.savedViews,
        comments: params.comments,
        orphanTags: params.orphanTags,
      });
    }
  };

  return (
    <div className="space-y-6 pb-24">
      {/* Header Info */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold flex items-center gap-2">
            <Eraser className="size-5 text-primary" /> Cleanup & Reset
          </h2>
          <p className="text-[13px] text-muted-foreground mt-0.5">
            Reset metadata, custom labels, and user preferences back to default. Underlying databases are never
            modified.
          </p>
        </div>
      </div>

      {/* Scope Selector Card */}
      <Card className="p-4 space-y-4">
        <div>
          <label className="text-[13px] font-medium block mb-1">Select Cleanup Scope</label>
          <p className="text-[12px] text-muted-foreground mb-3">
            Choose whether to clean personal/workspace preferences or target one or more connections to reset them as
            brand newly added.
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setParams({ scope: "global" })}
              className={`flex items-start gap-3 p-3.5 rounded-lg border text-left transition-all ${
                activeScope === "global"
                  ? "bg-primary/5 border-primary ring-1 ring-primary/20"
                  : "bg-card border-border hover:bg-muted/40"
              }`}
            >
              <div
                className={`p-2 rounded-md border shrink-0 ${
                  activeScope === "global"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-muted text-muted-foreground border-border"
                }`}
              >
                <Sliders className="size-4" />
              </div>
              <div>
                <div className="font-medium text-[13.5px]">User Preferences & Workspace</div>
                <div className="text-[12px] text-muted-foreground mt-0.5">
                  Clean personal preferences, query view settings, pinned dashboards, and orphan tags without touching
                  connections.
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => setParams({ scope: "connection" })}
              className={`flex items-start gap-3 p-3.5 rounded-lg border text-left transition-all ${
                activeScope === "connection"
                  ? "bg-primary/5 border-primary ring-1 ring-primary/20"
                  : "bg-card border-border hover:bg-muted/40"
              }`}
            >
              <div
                className={`p-2 rounded-md border shrink-0 ${
                  activeScope === "connection"
                    ? "bg-primary text-primary-foreground border-primary"
                    : "bg-muted text-muted-foreground border-border"
                }`}
              >
                <Database className="size-4" />
              </div>
              <div>
                <div className="font-medium text-[13.5px]">Connection Scope</div>
                <div className="text-[12px] text-muted-foreground mt-0.5">
                  Select one or more connections to reset custom labels, table/column overrides, tags, virtual FKs, and
                  preferences.
                </div>
              </div>
            </button>
          </div>
        </div>

        {/* Connection Scope Picker when connection scope is selected */}
        {activeScope === "connection" && (
          <div className="pt-2 border-t border-border/60 space-y-3">
            <div>
              <label className="text-[12.5px] font-medium text-foreground mb-1.5 block">
                Connections to clean (select one or multiple)
              </label>
              <div className="p-2.5 rounded-lg border border-border bg-muted/20">
                <ConnectionScopePicker
                  value={params.connection}
                  onChange={handleScopePickerChange}
                  placeholder="Add connection to cleanup scope…"
                  className="w-full"
                />
              </div>
            </div>

            {/* Selected Connections list */}
            {selectedConnections.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                {selectedConnections.map((conn) => {
                  if (!conn) return null;
                  return (
                    <div
                      key={conn.id}
                      className="flex items-center justify-between gap-2.5 p-2.5 rounded-lg border border-border bg-muted/30"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <div className="shrink-0 grid place-items-center size-7 rounded border bg-background border-border">
                          <EngineIcon engine={conn.engine} className="size-3.5" />
                        </div>
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-medium text-[13px] truncate">{conn.label}</span>
                            <Badge variant="secondary" className="text-[10px] py-0 px-1.5">
                              {ENGINE_LABELS[conn.engine] || conn.engine}
                            </Badge>
                          </div>
                          <div className="text-[11px] text-muted-foreground truncate">
                            {conn.database} • {conn.name}
                          </div>
                        </div>
                      </div>

                      {conn.tags && conn.tags.length > 0 && (
                        <div className="flex items-center gap-1 shrink-0">
                          {conn.tags.slice(0, 2).map((t) => (
                            <Badge
                              key={t}
                              variant="secondary"
                              style={tagChipStyle(t)}
                              className="text-[10px] py-0 px-1.5"
                            >
                              {t}
                            </Badge>
                          ))}
                          {conn.tags.length > 2 && (
                            <Badge variant="secondary" className="text-[10px] py-0 px-1">
                              +{conn.tags.length - 2}
                            </Badge>
                          )}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* Target User Switch */}
        <div className="pt-2 border-t border-border/60 flex items-center justify-between gap-4 flex-wrap">
          <div>
            <span className="text-[12.5px] font-medium block">Preference Target</span>
            <span className="text-[11.5px] text-muted-foreground">
              Choose whether preference resets affect only your login or all users across the organization.
            </span>
          </div>
          <div className="flex items-center gap-1.5 p-1 bg-muted rounded-md border border-border">
            <button
              type="button"
              onClick={() => setParams({ target: "currentUser" })}
              className={`text-[12px] px-2.5 py-1 rounded font-medium transition-all ${
                params.target === "currentUser"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              My Account Only
            </button>
            <button
              type="button"
              onClick={() => setParams({ target: "allUsers" })}
              className={`text-[12px] px-2.5 py-1 rounded font-medium transition-all ${
                params.target === "allUsers"
                  ? "bg-background text-foreground shadow-xs"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              All Users
            </button>
          </div>
        </div>
      </Card>

      {/* Switches Section */}
      <div className="space-y-3">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <RotateCcw className="size-4 text-muted-foreground" />
            {activeScope === "connection"
              ? `Connection Customization Switches (${params.connection.length} connection${
                  params.connection.length === 1 ? "" : "s"
                } selected)`
              : "Workspace & User Cleanup Options"}
          </h3>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="xs" onClick={() => handleToggleAll(true)}>
              <CheckCheck className="size-3.5 mr-1" /> Select All
            </Button>
            <Button variant="ghost" size="xs" onClick={() => handleToggleAll(false)}>
              Deselect All
            </Button>
          </div>
        </div>

        {/* Connection-specific options */}
        {activeScope === "connection" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <SwitchItem
              id="clean-labels"
              icon={Sparkles}
              title="Custom Labels & Descriptions"
              description="Reset connection custom title and description, and clear custom display labels/notes on tables and columns."
              countBadge={
                stats?.hasLabel || stats?.hasDescription ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    Customized
                  </Badge>
                ) : undefined
              }
              checked={params.labels}
              onCheckedChange={(checked) => setParams({ labels: checked })}
            />

            <SwitchItem
              id="clean-tags"
              icon={Tag}
              title="Connection & Table Tags"
              description="Remove all tags assigned to selected connection(s) and clear tag assignments on individual tables."
              countBadge={
                stats && stats.connectionTagsCount + stats.tableTagsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.connectionTagsCount + stats.tableTagsCount} tags
                  </Badge>
                ) : undefined
              }
              checked={params.tags}
              onCheckedChange={(checked) => setParams({ tags: checked })}
            />

            <SwitchItem
              id="clean-preferences"
              icon={Sliders}
              title="User Preferences & Views"
              description="Reset query history, personal table sort/filter states, and column visibility settings for selected connection(s)."
              countBadge={
                stats && stats.userConnPrefsCount + stats.userTablePrefsCount + stats.userColumnPrefsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.userConnPrefsCount + stats.userTablePrefsCount + stats.userColumnPrefsCount} saved
                  </Badge>
                ) : undefined
              }
              checked={params.preferences}
              onCheckedChange={(checked) => setParams({ preferences: checked })}
            />

            <SwitchItem
              id="clean-overrides"
              icon={FileSpreadsheet}
              title="Schema Overrides & Widgets"
              description="Reset table visibility (hidden flags), searchable flags, custom PKs, and column widgets/readonly flags."
              countBadge={
                stats && stats.tableOverridesCount + stats.columnOverridesCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.tableOverridesCount + stats.columnOverridesCount} overrides
                  </Badge>
                ) : undefined
              }
              checked={params.overrides}
              onCheckedChange={(checked) => setParams({ overrides: checked })}
            />

            <SwitchItem
              id="clean-vfk"
              icon={Link2}
              title="Virtual Foreign Keys"
              description="Delete all virtual foreign keys and manual relationships connecting into or out of the selected databases."
              countBadge={
                stats && stats.virtualFksCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.virtualFksCount} relations
                  </Badge>
                ) : undefined
              }
              checked={params.virtualFks}
              onCheckedChange={(checked) => setParams({ virtualFks: checked })}
            />

            <SwitchItem
              id="clean-savedviews"
              icon={Bookmark}
              title="Saved Table Views"
              description="Delete named filter presets and saved views created for tables under the selected connection(s)."
              countBadge={
                stats && stats.savedViewsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.savedViewsCount} views
                  </Badge>
                ) : undefined
              }
              checked={params.savedViews}
              onCheckedChange={(checked) => setParams({ savedViews: checked })}
            />

            <SwitchItem
              id="clean-comments"
              icon={MessageSquare}
              title="Record Comments & Notes"
              description="Remove all comments, annotations, and notes attached to rows in the selected connection(s)."
              countBadge={
                stats && stats.commentsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.commentsCount} comments
                  </Badge>
                ) : undefined
              }
              checked={params.comments}
              onCheckedChange={(checked) => setParams({ comments: checked })}
            />

            <SwitchItem
              id="clean-teams"
              icon={Users}
              title="Team Access Grants"
              description="Remove team access associations and explicit permissions assigned to the selected connection(s)."
              countBadge={
                stats && stats.teamGrantsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.teamGrantsCount} teams
                  </Badge>
                ) : undefined
              }
              checked={params.teamGrants}
              onCheckedChange={(checked) => setParams({ teamGrants: checked })}
            />
          </div>
        )}

        {/* Global / No Connection options */}
        {activeScope === "global" && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <SwitchItem
              id="global-prefs"
              icon={Sliders}
              title="User Preferences & View Settings"
              description="Reset personal console preferences, query history, saved table column visibilities, and custom grid sort states."
              countBadge={
                stats &&
                stats.userPrefsCount +
                  stats.userConnPrefsCount +
                  stats.userTablePrefsCount +
                  stats.userColumnPrefsCount >
                  0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.userPrefsCount +
                      stats.userConnPrefsCount +
                      stats.userTablePrefsCount +
                      stats.userColumnPrefsCount}{" "}
                    entries
                  </Badge>
                ) : undefined
              }
              checked={params.userPrefs}
              onCheckedChange={(checked) => setParams({ userPrefs: checked })}
            />

            <SwitchItem
              id="global-pins"
              icon={Pin}
              title="Pinned Dashboards"
              description="Clear dashboard bookmarks and pins from the dashboard list."
              countBadge={
                stats && stats.dashboardPinsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.dashboardPinsCount} pinned
                  </Badge>
                ) : undefined
              }
              checked={params.dashboardPins}
              onCheckedChange={(checked) => setParams({ dashboardPins: checked })}
            />

            <SwitchItem
              id="global-savedviews"
              icon={Bookmark}
              title="Saved Table Views"
              description="Delete all saved table views and filter presets across the workspace."
              countBadge={
                stats && stats.savedViewsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.savedViewsCount} views
                  </Badge>
                ) : undefined
              }
              checked={params.savedViews}
              onCheckedChange={(checked) => setParams({ savedViews: checked })}
            />

            <SwitchItem
              id="global-comments"
              icon={MessageSquare}
              title="Record Comments & Annotations"
              description="Delete all user record annotations and comment threads across all tables."
              countBadge={
                stats && stats.commentsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.commentsCount} comments
                  </Badge>
                ) : undefined
              }
              checked={params.comments}
              onCheckedChange={(checked) => setParams({ comments: checked })}
            />

            <SwitchItem
              id="global-tags"
              icon={Tag}
              title="Prune Orphan Tags"
              description="Remove unused tags from the database that are no longer assigned to any connection, dashboard, or team."
              countBadge={
                stats && stats.orphanTagsCount > 0 ? (
                  <Badge variant="secondary" className="text-[11px] py-0">
                    {stats.orphanTagsCount} orphan tags
                  </Badge>
                ) : undefined
              }
              checked={params.orphanTags}
              onCheckedChange={(checked) => setParams({ orphanTags: checked })}
            />
          </div>
        )}
      </div>

      {/* Safety Notice Banner */}
      <div className="flex items-start gap-3 p-3.5 rounded-lg border border-amber-500/20 bg-amber-500/5 text-amber-900 dark:text-amber-200">
        <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-[12.5px] leading-relaxed">
          <span className="font-semibold">Safe and non-destructive to your databases: </span>
          Lizard's cleanup only modifies Lizard-specific metadata (saved in the local SQLite catalog). No rows, columns,
          or schemas in your connected PostgreSQL or other external databases will ever be deleted or altered.
        </div>
      </div>

      {/* Bottom Floating / Fixed Action Bar */}
      <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-border bg-card text-card-foreground px-6 py-3 shadow-lg">
        <div className="container mx-auto flex items-center justify-between gap-4">
          <div className="flex items-center gap-2 text-[13px] text-muted-foreground">
            <span className="inline-block size-2 rounded-full bg-emerald-500" />
            <span>
              {selectedItemsCount} option{selectedItemsCount === 1 ? "" : "s"} selected
            </span>
            {activeScope === "connection" && params.connection.length > 0 && (
              <span className="hidden sm:inline">
                for{" "}
                <span className="font-medium text-foreground">
                  {params.connection.length === 1 ? params.connection[0] : `${params.connection.length} connections`}
                </span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-3">
            <Button
              variant="outline"
              size="sm"
              onClick={() => handleToggleAll(false)}
              disabled={selectedItemsCount === 0 || cleanupMutation.isPending}
            >
              Reset Selection
            </Button>
            <Button
              variant="destructive"
              size="sm"
              onClick={handleRunClean}
              disabled={
                selectedItemsCount === 0 ||
                (activeScope === "connection" && params.connection.length === 0) ||
                cleanupMutation.isPending
              }
              className="gap-2 font-semibold shadow-sm"
            >
              <Eraser className="size-4" />
              {cleanupMutation.isPending
                ? "Cleaning..."
                : activeScope === "connection"
                  ? params.connection.length > 1
                    ? `Reset ${params.connection.length} Connections`
                    : "Reset Connection to Brand New"
                  : "Clean Selected Items"}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}
