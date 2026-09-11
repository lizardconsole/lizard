"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { z } from "zod";
import { createQuerySchema } from "@/hooks/use-query-schema";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout, type GridLayoutProps } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Settings2, Plus, Copy, Edit, Rows3, ChevronDown } from "lucide-react";
import type { BlockSpec, Dashboard, DashboardRow, DashboardSummary, DashboardVariable, Panel } from "@/lib/types";
import type { DatetimeRange } from "@/lib/date-presets";
import { request } from "@/lib/request";
import { DashboardPinButton } from "@/components/charts/dashboard-pin-button";
import {
  appendRow,
  collapseRow,
  expandRow,
  hiddenPanelIds,
  insertPanelInRow,
  removeRow,
  remapRowPanelIds,
  rowLayoutId,
} from "@/lib/dashboard-rows";
import { PanelCard } from "./panel-card";
import { RowHeader } from "./row-header";
import { AddPanelModal } from "./add-panel-modal";
import { EditPanelModal } from "./edit-panel-modal";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/hooks/alert";
import { usePref } from "@/hooks/use-pref";
import { Checkbox } from "@/components/ui/checkbox";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { referencesVariable, DATETIME_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { DashboardSaveDialog } from "../dashboard-save-dialog";
import { variablesChanged, variablesToPersist, detectDatetimeDefaultChange } from "./edit-session";

function tempPanelId() {
  return `draft-${crypto.randomUUID()}`;
}

const EMPTY_ROW_COLLAPSE_PREFS: Record<string, boolean> = {};

const useEditParams = createQuerySchema({ edit: z.coerce.boolean(), panel: z.uuid().optional() });

interface GridDashboardViewProps {
  dash: Dashboard;
  sortedPanels: Panel[];
  variables: DashboardVariable[];
  datetime: DashboardVariable;
  updateVar: (name: string, patch: Partial<DashboardVariable>) => void;
  updateDatetime: (patch: Partial<DashboardVariable>) => void;
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect: (from: string, to: string) => void;
  onPatch: (fields: { refreshSeconds?: number | null }) => void;
  otherDashboards: DashboardSummary[];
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
  onPatch,
  otherDashboards,
}: GridDashboardViewProps) {
  const qc = useQueryClient();
  const { isEditor } = useAuth();
  const [adding, setAdding] = useState(false);

  const [addingToRow, setAddingToRow] = useState<string | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [saving, setSaving] = useState(false);
  const confirmDiscard = useConfirm({
    description: "Your edits to this dashboard's panels haven't been saved. Leaving now will discard them.",
    confirmLabel: "Discard",
    destructive: true,
  });

  const [{ edit: editModeParam, panel: editingPanelId }, setEditParam] = useEditParams();
  const editMode = editModeParam && isEditor;
  const [draftPanels, setDraftPanels] = useState<Panel[] | null>(null);
  const savedRows = useMemo(() => dash.options.rows ?? [], [dash.options.rows]);
  const [draftRows, setDraftRows] = useState<DashboardRow[] | null>(null);
  const [saveDatetimeDefault, setSaveDatetimeDefault] = useState(false);

  const [rowCollapsePrefs, setRowCollapsePrefs] = usePref<Record<string, boolean>>(
    `dashboard.rows.collapsed.${dash.id}`,
    EMPTY_ROW_COLLAPSE_PREFS,
  );
  const viewRows = useMemo(() => {
    let state = { rows: savedRows, panels: sortedPanels };
    for (const [rowId, wantCollapsed] of Object.entries(rowCollapsePrefs)) {
      const row = state.rows.find((r) => r.id === rowId);
      if (!row || row.collapsed === wantCollapsed) continue;
      state = wantCollapsed ? collapseRow(state, rowId) : expandRow(state, rowId);
    }
    return state.rows;
  }, [savedRows, sortedPanels, rowCollapsePrefs]);
  useEffect(() => {
    if (editMode && draftPanels === null) {
      setDraftPanels(sortedPanels);
      setDraftRows(savedRows);
    }
    if (!editMode && draftPanels !== null) {
      setDraftPanels(null);
      setDraftRows(null);
    }
    setSaveDatetimeDefault(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMode]);

  const panels = editMode && draftPanels !== null ? draftPanels : sortedPanels;
  const editingPanel = editMode && editingPanelId ? (panels.find((p) => p.id === editingPanelId) ?? null) : null;
  const rows = editMode ? (draftRows ?? savedRows) : viewRows;
  const variablesDirty = editMode && variablesChanged(dash.variables, variables);
  const datetimeDefaultCandidate = detectDatetimeDefaultChange(datetime, dash.options.datetimeDefault);
  const dirty =
    editMode &&
    ((draftPanels !== null &&
      (JSON.stringify(draftPanels) !== JSON.stringify(sortedPanels) ||
        JSON.stringify(draftRows ?? savedRows) !== JSON.stringify(savedRows))) ||
      variablesDirty ||
      (saveDatetimeDefault && datetimeDefaultCandidate !== null));

  const toggleRow = (row: DashboardRow) => {
    if (editMode) {
      const state = { rows, panels };
      const next = row.collapsed ? expandRow(state, row.id) : collapseRow(state, row.id);
      setDraftRows(next.rows);
      setDraftPanels(next.panels);
    } else {
      setRowCollapsePrefs({ ...rowCollapsePrefs, [row.id]: !row.collapsed });
    }
  };

  const hiddenIds = useMemo(() => hiddenPanelIds(rows), [rows]);
  const visiblePanels = useMemo(() => panels.filter((p) => !hiddenIds.has(p.id)), [panels, hiddenIds]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const exitEditMode = async (discardIfDirty: boolean) => {
    if (dirty && !discardIfDirty && !(await confirmDiscard("Discard unsaved changes?"))) return;
    setDraftPanels(null);
    setEditParam({ edit: null, panel: null });
  };

  const usesDatetimeToken = useMemo(
    () => panels.some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME)),
    [panels],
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

  const nextDraftPos = () => {
    const panelBottom = (draftPanels ?? []).reduce((m, p) => (hiddenIds.has(p.id) ? m : Math.max(m, p.y + p.h)), 0);
    const rowBottom = (draftRows ?? []).reduce((m, r) => Math.max(m, r.y + 1), 0);
    return { x: 0, y: Math.max(panelBottom, rowBottom), w: 6, h: 8 };
  };

  const handleLayoutChange = (layout: Layout) => {
    if (!draftPanels) return;
    const layoutById = new Map(layout.map((l) => [String(l.i), l]));
    const panelsChanged = draftPanels.some((p) => {
      const l = layoutById.get(p.id);
      return l && (p.x !== l.x || p.y !== l.y || p.w !== l.w || p.h !== l.h);
    });
    const rowsChanged = (draftRows ?? []).some((r) => {
      const l = layoutById.get(rowLayoutId(r.id));
      return l && r.y !== l.y;
    });
    if (!panelsChanged && !rowsChanged) return;
    if (panelsChanged) {
      setDraftPanels((prev) =>
        (prev ?? []).map((p) => {
          const l = layoutById.get(p.id);
          return l ? { ...p, x: l.x, y: l.y, w: l.w, h: l.h } : p;
        }),
      );
    }
    if (rowsChanged) {
      setDraftRows((prev) =>
        (prev ?? []).map((r) => {
          const l = layoutById.get(rowLayoutId(r.id));
          return l ? { ...r, y: l.y } : r;
        }),
      );
    }
  };

  const deletePanelDraft = (p: Panel) => {
    // Where to put it back if the undo is taken — read now, while the panel
    // is still in the draft.
    const index = (draftPanels ?? []).findIndex((x) => x.id === p.id);
    setDraftPanels((prev) => (prev ?? []).filter((x) => x.id !== p.id));
    toast(`Deleted panel "${p.spec.title}"`, {
      action: {
        label: "Undo",
        onClick: () => {
          setDraftPanels((prev) => {
            if (!prev || prev.some((x) => x.id === p.id)) return prev;
            const next = [...prev];
            next.splice(index, 0, p);
            return next;
          });
        },
      },
    });
  };

  const handleAddRow = () => setDraftRows(appendRow({ rows, panels }, "New row").rows);

  const deleteRowDraft = (row: DashboardRow) => {
    const next = removeRow({ rows, panels }, row.id);
    setDraftRows(next.rows);
    setDraftPanels(next.panels);
    toast(`Deleted row "${row.title || "Untitled row"}"`, {
      description: "Its panels are still here.",
    });
  };

  const handleAddPanel = (spec: BlockSpec) => {
    const panel = { id: tempPanelId(), dashboardId: dash.id, spec, ...nextDraftPos() };
    if (addingToRow) {
      // insertPanelInRow picks the position; nextDraftPos only supplied the size.
      const next = insertPanelInRow({ rows, panels }, addingToRow, panel);
      setDraftRows(next.rows);
      setDraftPanels(next.panels);
      return;
    }
    setDraftPanels((prev) => [...(prev ?? []), panel]);
  };

  const handleEditPanelSave = (spec: BlockSpec) => {
    if (!editingPanel) return;
    const id = editingPanel.id;
    setDraftPanels((prev) => (prev ?? []).map((p) => (p.id === id ? { ...p, spec } : p)));
  };

  const duplicatePanelDraft = (p: Panel) => {
    setDraftPanels((prev) => [
      ...(prev ?? []),
      {
        id: tempPanelId(),
        dashboardId: dash.id,
        spec: { ...p.spec, title: `${p.spec.title} (copy)` },
        ...nextDraftPos(),
      },
    ]);
    toast(`Duplicated "${p.spec.title}"`);
  };

  const copyPanelTo = async (p: Panel, targetId: string, targetName: string) => {
    try {
      await request.post(`/api/dashboards/${targetId}/panels`, { spec: p.spec });
    } catch (e) {
      toast(e instanceof Error ? e.message : `Couldn't copy to ${targetName}`);
      return;
    }
    toast(`Copied "${p.spec.title}" to ${targetName}`);
    qc.invalidateQueries({ queryKey: ["dashboard", targetId] });
  };

  const commitDraft = async () => {
    if (!draftPanels) return;
    setSaving(true);
    try {
      const byId = new Map(dash.panels.map((p) => [p.id, p]));
      const draftIds = new Set(draftPanels.map((p) => p.id));
      const creates = draftPanels.filter((p) => p.id.startsWith("draft-"));
      const specUpdates = draftPanels.filter((p) => {
        if (p.id.startsWith("draft-")) return false;
        const orig = byId.get(p.id);
        return orig && JSON.stringify(orig.spec) !== JSON.stringify(p.spec);
      });
      const layoutChanged = draftPanels.filter((p) => {
        if (p.id.startsWith("draft-")) return false;
        const orig = byId.get(p.id);
        return orig && (orig.x !== p.x || orig.y !== p.y || orig.w !== p.w || orig.h !== p.h);
      });
      const deletes = dash.panels.filter((p) => !draftIds.has(p.id));

      const createdIds = new Map<string, string>();

      for (const p of creates) {
        const body = await request.post<{ id: string }>(`/api/dashboards/${dash.id}/panels`, {
          spec: p.spec,
          pos: { x: p.x, y: p.y, w: p.w, h: p.h },
        });
        const createdId = p.id;
        createdIds.set(createdId, body.id);
        setDraftPanels((prev) => (prev ?? []).map((x) => (x.id === createdId ? { ...x, id: body.id } : x)));
        setDraftRows((prev) => (prev ? remapRowPanelIds(prev, createdIds) : prev));
      }

      await Promise.all([
        ...specUpdates.map((p) => request.patch(`/api/panels/${p.id}`, { spec: p.spec })),
        ...deletes.map((p) => request.del(`/api/panels/${p.id}`)),
      ]);

      if (layoutChanged.length > 0) {
        await request.patch(`/api/dashboards/${dash.id}/layout`, {
          panels: layoutChanged.map((p) => ({ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h })),
        });
      }

      const rowsToSave = remapRowPanelIds(draftRows ?? savedRows, createdIds);
      const optionsToSave: { rows?: DashboardRow[]; datetimeDefault?: DatetimeRange } = {};
      if (JSON.stringify(rowsToSave) !== JSON.stringify(savedRows)) optionsToSave.rows = rowsToSave;
      if (saveDatetimeDefault && datetimeDefaultCandidate) optionsToSave.datetimeDefault = datetimeDefaultCandidate;
      if (Object.keys(optionsToSave).length > 0) {
        await request.patch(`/api/dashboards/${dash.id}`, { options: optionsToSave });
      }

      if (variablesDirty) {
        await request.patch(`/api/dashboards/${dash.id}`, { variables: variablesToPersist(dash.variables, variables) });
      }

      const versionSaved = await request
        .post(`/api/dashboards/${dash.id}/versions`)
        .then(() => true)
        .catch(() => false);

      await qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
      setDraftPanels(null);
      setDraftRows(null);
      setEditParam({ edit: null, panel: null });
      toast(versionSaved ? "Dashboard saved" : "Dashboard saved, but the version snapshot failed");
    } catch (e) {
      toast((e as Error).message || "Couldn't save changes");
    } finally {
      setSaving(false);
    }
  };

  const renderCard = (p: Panel) => (
    <ErrorBoundary>
      <PanelCard
        panel={p}
        refreshSeconds={dash.refreshSeconds}
        variables={[...variables, datetime]}
        editable={editMode}
        otherDashboards={otherDashboards}
        onDelete={() => deletePanelDraft(p)}
        onEdit={() => setEditParam({ panel: p.id })}
        onDuplicate={() => duplicatePanelDraft(p)}
        onCopyTo={(targetId, targetName) => copyPanelTo(p, targetId, targetName)}
        onCrossFilter={onCrossFilter}
        onTimeRangeSelect={hasDatetime ? onTimeRangeSelect : undefined}
      />
    </ErrorBoundary>
  );

  const renderRow = (row: DashboardRow) => (
    <RowHeader
      row={row}
      panelCount={row.panelIds.length}
      editable={editMode}
      onToggle={() => toggleRow(row)}
      onRename={(title) => setDraftRows((prev) => (prev ?? []).map((r) => (r.id === row.id ? { ...r, title } : r)))}
      onAddPanel={() => {
        setAddingToRow(row.id);
        setAdding(true);
      }}
      onDelete={() => deleteRowDraft(row)}
    />
  );

  const items = [
    ...rows.map((r) => ({ key: rowLayoutId(r.id), y: r.y, node: renderRow(r), height: 1 })),
    ...visiblePanels.map((p) => ({ key: p.id, y: p.y, node: renderCard(p), height: p.h })),
  ].sort((a, b) => a.y - b.y);

  const layout = useMemo<Layout>(
    () => [
      ...visiblePanels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 1, minH: 3 })),
      // Full width, one unit tall, and fixed at both — a row is a divider,
      // not something to size.
      ...rows.map((r) => ({
        i: rowLayoutId(r.id),
        x: 0,
        y: r.y,
        w: 12,
        h: 1,
        minW: 12,
        maxW: 12,
        minH: 1,
        maxH: 1,
        isResizable: false,
      })),
    ],
    [visiblePanels, rows],
  );

  const stacked = mounted && width < 768;

  return (
    <div>
      <Breadcrumbs
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: dash.name }]}
      />
      <div className="flex items-center gap-1 mb-1 flex-wrap">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        <DashboardPinButton dashboardId={dash.id} pinned={!!dash.pinned} variant="ghost" size="icon-sm" />
        <span className="flex-1" />
        <ButtonGroup className="flex-wrap justify-end">
          <ButtonGroup>
            {(dash.options.showDatetime || usesDatetimeToken) && (
              <VariableValueControl variable={datetime} onChange={updateDatetime} />
            )}
            {isEditor && (
              <AutoRefreshSelect
                value={(dash.refreshSeconds ?? 0) * 1000}
                onChange={(ms) => onPatch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
              />
            )}
          </ButtonGroup>
          {editMode && datetimeDefaultCandidate !== null && (
            <label className="flex items-center gap-1.5 text-[12px] select-none cursor-pointer whitespace-nowrap px-1">
              <Checkbox checked={saveDatetimeDefault} onCheckedChange={(c) => setSaveDatetimeDefault(c === true)} />
              Save as default range
            </label>
          )}
          {editMode && (
            <>
              <ButtonGroup>
                <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                  <Plus className="size-3.5" /> Add panel
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger
                    render={<Button size="icon-sm" variant="secondary" aria-label="More to add" title="More to add" />}
                  >
                    <ChevronDown className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={handleAddRow}>
                      <Rows3 className="size-3.5" /> Add row
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            </>
          )}
          {isEditor && (
            <ButtonGroup>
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
              {editMode ? (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Duplicate this dashboard"
                  title="Duplicate this dashboard"
                  onClick={() => setDuplicating(true)}
                >
                  <Copy className="size-3.5" />
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Edit this dashboard"
                  title="Edit this dashboard"
                  onClick={() => setEditParam({ edit: true })}
                >
                  <Edit className="size-3.5" />
                </Button>
              )}
            </ButtonGroup>
          )}
          {editMode && (
            <ButtonGroup>
              <Button size="sm" variant="secondary" onClick={() => exitEditMode(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={saving || !dirty} onClick={commitDraft}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </ButtonGroup>
          )}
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
          <div className="space-y-2">
            {items.map((item) => (
              <div key={item.key} style={{ height: item.height * 40 }}>
                {item.node}
              </div>
            ))}
          </div>
        ) : (
          <GridLayout
            width={width}
            layout={layout}
            gridConfig={{ cols: 12, rowHeight: 40, margin: [8, 8], containerPadding: [0, 0] }}
            dragConfig={{ enabled: editMode, handle: ".drag-handle" }}
            resizeConfig={{ enabled: editMode }}
            positionStrategy={positionStrategy}
            onLayoutChange={handleLayoutChange}
          >
            {items.map((item) => (
              <div key={item.key}>{item.node}</div>
            ))}
          </GridLayout>
        )}
      </div>

      {adding && (
        <AddPanelModal
          variables={hasDatetime ? [...variables, datetime] : variables}
          onAdd={handleAddPanel}
          onClose={() => {
            setAdding(false);
            setAddingToRow(null);
          }}
        />
      )}
      {editingPanel && (
        <EditPanelModal
          panel={editingPanel}
          variables={hasDatetime ? [...variables, datetime] : variables}
          onClose={() => setEditParam({ panel: null })}
          onSave={handleEditPanelSave}
        />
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
        layoutEditable={false}
        submitLabel="Duplicate"
        onSubmit={async ({ name, tags, shared, teamIds, layout }) => {
          const body = await request.post<{ id: string }>(`/api/dashboards/${dash.id}/duplicate`, {
            name,
            tags,
            shared,
            teamIds,
            layout,
          });
          qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
          window.location.href = `/dashboards/${body.id}?edit=true`;
        }}
      />
    </div>
  );
}
