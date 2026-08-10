"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useQueryParams } from "@/hooks/use-query-param";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout, type GridLayoutProps } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Pin, Settings2, Plus, Copy, Edit, GripVertical, Download, MoreVertical, Pencil, Search, X } from "lucide-react";
import type { Dashboard, DashboardVariable, Panel } from "@/lib/types";
import { PanelCard } from "./panel-card";
import { AddPanelModal } from "./add-panel-modal";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { referencesVariable, DATETIME_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { DashboardSaveDialog } from "../dashboard-save-dialog";

const UNDO_DELAY_MS = 5000;
const pendingPanelDeletes = new Map<string, ReturnType<typeof setTimeout>>();

interface GridDashboardViewProps {
  dash: Dashboard;
  sortedPanels: Panel[];
  variables: DashboardVariable[];
  datetime: DashboardVariable;
  updateVar: (name: string, patch: Partial<DashboardVariable>) => void;
  updateDatetime: (patch: Partial<DashboardVariable>) => void;
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect: (from: string, to: string) => void;
  onTogglePin: () => void;
  onEditPanel: (panel: Panel) => void;
  onPatch: (fields: { refreshSeconds?: number | null }) => void;
  otherDashboards: Dashboard[];
}

export function GridDashboardView({
  dash,
  sortedPanels,
  variables,
  datetime,
  updateVar,
  updateDatetime,
  onCrossFilter,
  onTimeRangeSelect,
  onTogglePin,
  onEditPanel,
  onPatch,
  otherDashboards,
}: GridDashboardViewProps) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  // `?edit=true` (the library's "New dashboard" and the duplicate flow both
  // land here) opens straight into edit mode instead of an empty read view.
  const [{ edit: editMode }, setEditParam] = useQueryParams(["edit"], 0, { edit: Boolean });
  const setEditMode = (next: boolean) => setEditParam({ edit: next });

  const usesDatetimeToken = useMemo(
    () => sortedPanels.some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME)),
    [sortedPanels],
  );
  const hasDatetime = dash.options.showDatetime || usesDatetimeToken;

  const { width, mounted, containerRef, measureWidth } = useContainerWidth({ measureBeforeMount: true });

  useEffect(() => {
    if (dash) measureWidth();
  }, [dash, measureWidth]);

  const positionStrategy = useMemo<NonNullable<GridLayoutProps["positionStrategy"]>>(
    () => ({
      type: "absolute",
      scale: 1,
      calcStyle: (pos) => ({
        position: "absolute",
        left: width > 0 ? `${(pos.left / width) * 100}%` : pos.left,
        width: width > 0 ? `${(pos.width / width) * 100}%` : pos.width,
        top: pos.top,
        height: pos.height,
      }),
    }),
    [width],
  );

  const saveLayout = (layout: Layout) => {
    const byId = new Map(dash.panels.map((p) => [p.id, p]));
    const changed = layout.some((l) => {
      const p = byId.get(String(l.i));
      return p && (p.x !== l.x || p.y !== l.y || p.w !== l.w || p.h !== l.h);
    });
    if (!changed) return;

    qc.setQueryData<Dashboard>(["dashboard", dash.id], (old) =>
      old
        ? {
          ...old,
          panels: old.panels.map((p) => {
            const l = layout.find((x) => String(x.i) === p.id);
            return l ? { ...p, x: l.x, y: l.y, w: l.w, h: l.h } : p;
          }),
        }
        : old,
    );

    fetch(`/api/dashboards/${dash.id}/layout`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        panels: layout.map((l) => ({ id: String(l.i), x: l.x, y: l.y, w: l.w, h: l.h })),
      }),
    });
  };

  const deletePanelWithUndo = (p: Panel, index: number) => {
    qc.setQueryData<Dashboard>(["dashboard", dash.id], (old) =>
      old ? { ...old, panels: old.panels.filter((x) => x.id !== p.id) } : old,
    );
    const timeout = setTimeout(async () => {
      pendingPanelDeletes.delete(p.id);
      await fetch(`/api/panels/${p.id}`, { method: "DELETE" });
    }, UNDO_DELAY_MS);
    pendingPanelDeletes.set(p.id, timeout);
    toast(`Deleted panel "${p.spec.title}"`, {
      duration: UNDO_DELAY_MS,
      action: {
        label: "Undo",
        onClick: () => {
          const pending = pendingPanelDeletes.get(p.id);
          if (pending) clearTimeout(pending);
          pendingPanelDeletes.delete(p.id);
          qc.setQueryData<Dashboard>(["dashboard", dash.id], (old) => {
            if (!old || old.panels.some((x) => x.id === p.id)) return old;
            const panels = [...old.panels];
            panels.splice(index, 0, p);
            return { ...old, panels };
          });
        },
      },
    });
  };

  const duplicatePanel = async (p: Panel) => {
    const res = await fetch(`/api/dashboards/${dash.id}/panels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec: { ...p.spec, title: `${p.spec.title} (copy)` } }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast(body.error ?? "Couldn't duplicate panel");
      return;
    }
    qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
    toast(`Duplicated "${p.spec.title}"`);
  };

  const copyPanelTo = async (p: Panel, targetId: string, targetName: string) => {
    const res = await fetch(`/api/dashboards/${targetId}/panels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec: p.spec }),
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      toast(body.error ?? `Couldn't copy to ${targetName}`);
      return;
    }
    toast(`Copied "${p.spec.title}" to ${targetName}`);
    qc.invalidateQueries({ queryKey: ["dashboard", targetId] });
  };

  const renderCard = (p: Panel, i: number) => (
    <ErrorBoundary>
      <PanelCard
        panel={p}
        refreshSeconds={dash.refreshSeconds}
        variables={[...variables, datetime]}
        editable={editMode}
        otherDashboards={otherDashboards}
        onDelete={() => deletePanelWithUndo(p, i)}
        onEdit={() => onEditPanel(p)}
        onDuplicate={() => duplicatePanel(p)}
        onCopyTo={(targetId, targetName) => copyPanelTo(p, targetId, targetName)}
        onCrossFilter={onCrossFilter}
        onTimeRangeSelect={hasDatetime ? onTimeRangeSelect : undefined}
      />
    </ErrorBoundary>
  );

  const stacked = mounted && width < 768;

  return (
    <div>
      <Breadcrumbs
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: dash.name }]}
      />
      <div className="flex items-center gap-1 mb-1">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        <span className="flex-1" />
        {(dash.options.showDatetime || usesDatetimeToken) && (
          <VariableValueControl variable={datetime} onChange={updateDatetime} />
        )}
        <AutoRefreshSelect
          value={(dash.refreshSeconds ?? 0) * 1000}
          onChange={(ms) => onPatch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
        />
        <ButtonGroup>
          <Button
            size="sm"
            variant="secondary"
            aria-label={dash.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            title={dash.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            onClick={onTogglePin}
          >
            <Pin className={dash.pinned ? "size-3.5 fill-current" : "size-3.5"} />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Dashboard settings"
            title="Dashboard settings"
            nativeButton={false}
            render={<Link href={`/dashboards/${dash.id}/settings`} />}
          >
            <Settings2 className="size-3.5" />
          </Button>
          {editMode && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" /> Add panel
              </Button>
              <Button
                size="sm"
                variant="secondary"
                aria-label="Duplicate this dashboard"
                title="Duplicate this dashboard"
                onClick={() => setDuplicating(true)}
              >
                <Copy className="size-3.5" />
              </Button>
            </>
          )}
          <Button size="sm" variant={editMode ? "default" : "secondary"} onClick={() => setEditMode(!editMode)}>
            {editMode ? "Done" : <Edit />}
          </Button>
        </ButtonGroup>
      </div>

      {variables.length > 0 && (
        <div className="flex items-center gap-3 mb-5 flex-wrap">
          {variables.map((v) => (
            <div key={v.name} className="flex items-center gap-1.5">
              <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {v.label || v.name}
              </span>
              <VariableValueControl variable={v} onChange={(patch) => updateVar(v.name, patch)} />
            </div>
          ))}
        </div>
      )}

      <div ref={containerRef} className={editMode ? undefined : "rgl-view"}>
        {!mounted ? null : stacked ? (
          <div className="space-y-3">
            {sortedPanels.map((p, i) => (
              <div key={p.id} style={{ height: p.h * 40 }}>
                {renderCard(p, i)}
              </div>
            ))}
          </div>
        ) : (
          <GridLayout
            width={width}
            layout={sortedPanels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 3, minH: 4 }))}
            gridConfig={{ cols: 12, rowHeight: 40, margin: [12, 12], containerPadding: [0, 0] }}
            dragConfig={{ enabled: editMode, handle: ".drag-handle" }}
            resizeConfig={{ enabled: editMode }}
            positionStrategy={positionStrategy}
            onLayoutChange={saveLayout}
          >
            {sortedPanels.map((p, i) => (
              <div key={p.id}>{renderCard(p, i)}</div>
            ))}
          </GridLayout>
        )}
      </div>

      {adding && (
        <AddPanelModal dashboardId={dash.id} variables={[...variables, datetime]} onClose={() => setAdding(false)} />
      )}
      <DashboardSaveDialog
        open={duplicating}
        onOpenChange={setDuplicating}
        title="Duplicate dashboard"
        description="Copies every panel and variable. The copy belongs to you."
        defaultName={`${dash.name} (copy)`}
        defaultTags={dash.tags}
        defaultShared={dash.shared}
        defaultTeamIds={dash.teamIds}
        defaultLayout={dash.options.layout ?? (sortedPanels.length === 1 ? "solo" : "grid")}
        submitLabel="Duplicate"
        onSubmit={async ({ name, tags, shared, teamIds, layout }) => {
          const res = await fetch(`/api/dashboards/${dash.id}/duplicate`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ name, tags, shared, teamIds, layout }),
          });
          const body = await res.json();
          if (!res.ok) throw new Error(body.error ?? "Couldn't copy this dashboard");
          qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
          window.location.href = `/dashboards/${body.id}?edit=true`;
        }}
      />
    </div>
  );
}
