"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useQueryParams } from "@/hooks/use-query-param";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout, type GridLayoutProps } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Settings2, Plus, Copy, Edit, Rows3, ChevronDown } from "lucide-react";
import type { BlockSpec, Dashboard, DashboardRow, DashboardSummary, DashboardVariable, Panel } from "@/lib/types";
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
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { referencesVariable, DATETIME_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { DashboardSaveDialog } from "../dashboard-save-dialog";

function tempPanelId() {
  return `draft-${crypto.randomUUID()}`;
}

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
  // Which row the open add-panel modal is aiming at; null means the toolbar
  // opened it, which appends to the bottom of the grid.
  const [addingToRow, setAddingToRow] = useState<string | null>(null);
  const [editingPanel, setEditingPanel] = useState<Panel | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [saving, setSaving] = useState(false);
  const confirmDiscard = useConfirm({
    description: "Your edits to this dashboard's panels haven't been saved. Leaving now will discard them.",
    confirmLabel: "Discard",
    destructive: true,
  });
  // `?edit=true` (the library's "New dashboard" and the duplicate flow both
  // land here) opens straight into edit mode instead of an empty read view.
  // Gated on isEditor too — a viewer typing the param directly must not get
  // a working edit mode just because the URL asked for one.
  const [{ edit: editModeParam }, setEditParam] = useQueryParams(["edit"], 0, { edit: Boolean });
  const editMode = editModeParam && isEditor;

  // Draft state: while editing, this array — not `dash.panels` — is the
  // source of truth for the grid. Nothing here touches the network until
  // Save; seeded fresh from the server state each time edit mode is entered.
  const [draftPanels, setDraftPanels] = useState<Panel[] | null>(null);
  const savedRows = useMemo(() => dash.options.rows ?? [], [dash.options.rows]);
  const [draftRows, setDraftRows] = useState<DashboardRow[] | null>(null);
  // Collapsing in read mode is the reader's own view of a dashboard they may
  // not even own, so it stays here and is never written back — only edit
  // mode's draft reaches the server.
  const [viewRows, setViewRows] = useState<DashboardRow[] | null>(null);
  useEffect(() => {
    if (editMode && draftPanels === null) {
      setDraftPanels(sortedPanels);
      setDraftRows(savedRows);
      setViewRows(null);
    }
    if (!editMode && draftPanels !== null) {
      setDraftPanels(null);
      setDraftRows(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMode]);

  const panels = editMode && draftPanels !== null ? draftPanels : sortedPanels;
  const rows = (editMode ? draftRows : viewRows) ?? savedRows;
  const dirty =
    editMode &&
    draftPanels !== null &&
    (JSON.stringify(draftPanels) !== JSON.stringify(sortedPanels) ||
      JSON.stringify(draftRows ?? savedRows) !== JSON.stringify(savedRows));

  // Read mode has no panel draft to apply a row transform to, so it works
  // against the server's panels and throws the result away — the y shuffling
  // a collapse does only has to hold until the next render there.
  const applyRowChange = (next: { rows: DashboardRow[]; panels: Panel[] }) => {
    if (editMode) {
      setDraftRows(next.rows);
      setDraftPanels(next.panels);
    } else {
      setViewRows(next.rows);
    }
  };

  const toggleRow = (row: DashboardRow) => {
    const state = { rows, panels };
    applyRowChange(row.collapsed ? expandRow(state, row.id) : collapseRow(state, row.id));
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
    setEditParam({ edit: null });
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

  // Position for a newly added/duplicated draft panel — mirrors the server's
  // own default (POST /panels with no `pos`: {x:0, y:maxY, w:6, h:8}), so a
  // draft-created panel lands in the same place a saved one always has.
  // Row headers count toward the bottom edge too, so a panel added under an
  // empty row lands inside it rather than on top of its header.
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
    applyRowChange(removeRow({ rows, panels }, row.id));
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

  // Copying to *another* dashboard doesn't touch the one being edited here,
  // so it's outside the draft — this stays an immediate write, as before.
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

  // Diffs draftPanels against the last-known server state and fires the
  // batch of writes needed to catch it up, then snapshots a version. Draft
  // state is only cleared on full success — a failure leaves the user's
  // edits intact so nothing is lost.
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
      // Filled in as creates land, so a collapsed row saved in the same pass
      // stores the real ids of the panels it's holding, not the temp ones.
      const createdIds = new Map<string, string>();

      // Swap each temp id for its real one as soon as the create lands —
      // not after the whole batch — so a later failure in this same Save
      // (an update, a delete, the layout PATCH) leaves the draft pointing at
      // real ids. Otherwise a retry would see the old "draft-…" id again and
      // re-POST a panel that already exists server-side.
      for (const p of creates) {
        const res = await fetch(`/api/dashboards/${dash.id}/panels`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ spec: p.spec, pos: { x: p.x, y: p.y, w: p.w, h: p.h } }),
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error ?? "Couldn't create a panel");
        const createdId = p.id;
        createdIds.set(createdId, body.id);
        setDraftPanels((prev) => (prev ?? []).map((x) => (x.id === createdId ? { ...x, id: body.id } : x)));
        setDraftRows((prev) => (prev ? remapRowPanelIds(prev, createdIds) : prev));
      }

      await Promise.all([
        ...specUpdates.map(async (p) => {
          const res = await fetch(`/api/panels/${p.id}`, {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ spec: p.spec }),
          });
          if (!res.ok) throw new Error("Couldn't save an edited panel");
        }),
        ...deletes.map(async (p) => {
          const res = await fetch(`/api/panels/${p.id}`, { method: "DELETE" });
          if (!res.ok) throw new Error("Couldn't delete a panel");
        }),
      ]);

      if (layoutChanged.length > 0) {
        const res = await fetch(`/api/dashboards/${dash.id}/layout`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ panels: layoutChanged.map((p) => ({ id: p.id, x: p.x, y: p.y, w: p.w, h: p.h })) }),
        });
        if (!res.ok) throw new Error("Couldn't save the layout");
      }

      // Rows live in the dashboard's options blob, so they save as one PATCH
      // rather than per-row writes — and only when they actually changed, to
      // keep an ordinary panel edit from rewriting options it didn't touch.
      const rowsToSave = remapRowPanelIds(draftRows ?? savedRows, createdIds);
      if (JSON.stringify(rowsToSave) !== JSON.stringify(savedRows)) {
        const res = await fetch(`/api/dashboards/${dash.id}`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ options: { rows: rowsToSave } }),
        });
        if (!res.ok) throw new Error("Couldn't save the rows");
      }

      // Not fatal: every panel write above already landed, so the edits
      // themselves are safe either way — only the history entry for this
      // Save would be missing. Throwing here would re-open a draft whose
      // diff no longer matches reality (the writes it describes already
      // happened), risking a double-apply — most cheaply, a delete retried
      // against a panel that's already gone.
      const versionRes = await fetch(`/api/dashboards/${dash.id}/versions`, { method: "POST" });

      await qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
      setDraftPanels(null);
      setDraftRows(null);
      setEditParam({ edit: null });
      toast(versionRes.ok ? "Dashboard saved" : "Dashboard saved, but the version snapshot failed");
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
        onEdit={() => setEditingPanel(p)}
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

  // Rows and panels share one layout, so they also share one top-to-bottom
  // reading order — which is what the stacked (narrow-screen) fallback and
  // the grid's children both need. Not memoized: it holds rendered nodes, so
  // a dependency list would have to name everything renderCard closes over
  // (the refresh interval, the variable values, ...) and go stale the moment
  // it didn't. Sorting one dashboard's panels costs nothing next to that.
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
      <div className="flex items-center gap-1 mb-1">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        {/* Pinning is a personal bookmark, not something done *to* the
            dashboard — it belongs beside the name, the way a star does, and
            grouping it with Settings and Duplicate only made those two look
            like they were the same kind of thing too. */}
        <DashboardPinButton dashboardId={dash.id} pinned={!!dash.pinned} variant="ghost" size="icon-sm" />
        <span className="flex-1" />
        {/* One cluster per kind of thing, rather than one long strip: what
            data is shown, what to add to the dashboard, what to do with the
            dashboard itself, then the pair that ends the editing session. */}
        <ButtonGroup>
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
          {editMode && (
            <>
              {/* Split button: adding a panel is what this is for nearly
                  every time, so it stays one click, and the rarer things to
                  add hang off the chevron rather than each claiming its own
                  slot in the toolbar. */}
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
          {/* Managing the dashboard as a whole: one leaves for its settings,
              the other makes a copy of it. Both are about this dashboard as
              an object rather than about what's currently on it. Neither is
              shown to a viewer — both only ever lead to edits they can't save. */}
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
          variables={dash.options.showDatetime ? [...variables, datetime] : variables}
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
          variables={dash.options.showDatetime ? [...variables, datetime] : variables}
          onClose={() => setEditingPanel(null)}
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
