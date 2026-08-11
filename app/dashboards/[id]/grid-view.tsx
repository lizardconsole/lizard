"use client";

import { useState, useEffect, useMemo } from "react";
import Link from "next/link";
import { useQueryParams } from "@/hooks/use-query-param";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout, type GridLayoutProps } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Pin, Settings2, Plus, Copy, Edit } from "lucide-react";
import type { BlockSpec, Dashboard, DashboardVariable, Panel } from "@/lib/types";
import { PanelCard } from "./panel-card";
import { AddPanelModal } from "./add-panel-modal";
import { EditPanelModal } from "./edit-panel-modal";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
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
  onTogglePin: () => void;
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
  onPatch,
  otherDashboards,
}: GridDashboardViewProps) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editingPanel, setEditingPanel] = useState<Panel | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  // `?edit=true` (the library's "New dashboard" and the duplicate flow both
  // land here) opens straight into edit mode instead of an empty read view.
  const [{ edit: editMode }, setEditParam] = useQueryParams(["edit"], 0, { edit: Boolean });

  // Draft state: while editing, this array — not `dash.panels` — is the
  // source of truth for the grid. Nothing here touches the network until
  // Save; seeded fresh from the server state each time edit mode is entered.
  const [draftPanels, setDraftPanels] = useState<Panel[] | null>(null);
  useEffect(() => {
    if (editMode && draftPanels === null) setDraftPanels(sortedPanels);
    if (!editMode && draftPanels !== null) setDraftPanels(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editMode]);

  const panels = editMode && draftPanels !== null ? draftPanels : sortedPanels;
  const dirty = editMode && draftPanels !== null && JSON.stringify(draftPanels) !== JSON.stringify(sortedPanels);

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  const exitEditMode = (discardIfDirty: boolean) => {
    if (dirty && !discardIfDirty) {
      setConfirmDiscard(true);
      return;
    }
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
  const nextDraftPos = () => {
    const maxY = (draftPanels ?? []).reduce((m, p) => Math.max(m, p.y + p.h), 0);
    return { x: 0, y: maxY, w: 6, h: 8 };
  };

  const handleLayoutChange = (layout: Layout) => {
    if (!draftPanels) return;
    const layoutById = new Map(layout.map((l) => [String(l.i), l]));
    const changed = draftPanels.some((p) => {
      const l = layoutById.get(p.id);
      return l && (p.x !== l.x || p.y !== l.y || p.w !== l.w || p.h !== l.h);
    });
    if (!changed) return;
    setDraftPanels((prev) =>
      (prev ?? []).map((p) => {
        const l = layoutById.get(p.id);
        return l ? { ...p, x: l.x, y: l.y, w: l.w, h: l.h } : p;
      }),
    );
  };

  const deletePanelDraft = (p: Panel, index: number) => {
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

  const handleAddPanel = (spec: BlockSpec) => {
    setDraftPanels((prev) => [...(prev ?? []), { id: tempPanelId(), dashboardId: dash.id, spec, ...nextDraftPos() }]);
  };

  const handleEditPanelSave = (spec: BlockSpec) => {
    if (!editingPanel) return;
    const id = editingPanel.id;
    setDraftPanels((prev) => (prev ?? []).map((p) => (p.id === id ? { ...p, spec } : p)));
  };

  const duplicatePanelDraft = (p: Panel) => {
    setDraftPanels((prev) => [
      ...(prev ?? []),
      { id: tempPanelId(), dashboardId: dash.id, spec: { ...p.spec, title: `${p.spec.title} (copy)` }, ...nextDraftPos() },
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
        setDraftPanels((prev) => (prev ?? []).map((x) => (x.id === createdId ? { ...x, id: body.id } : x)));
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

      // Not fatal: every panel write above already landed, so the edits
      // themselves are safe either way — only the history entry for this
      // Save would be missing. Throwing here would re-open a draft whose
      // diff no longer matches reality (the writes it describes already
      // happened), risking a double-apply — most cheaply, a delete retried
      // against a panel that's already gone.
      const versionRes = await fetch(`/api/dashboards/${dash.id}/versions`, { method: "POST" });

      await qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
      setDraftPanels(null);
      setEditParam({ edit: null });
      toast(versionRes.ok ? "Dashboard saved" : "Dashboard saved, but the version snapshot failed");
    } catch (e) {
      toast((e as Error).message || "Couldn't save changes");
    } finally {
      setSaving(false);
    }
  };

  const renderCard = (p: Panel, i: number) => (
    <ErrorBoundary>
      <PanelCard
        panel={p}
        refreshSeconds={dash.refreshSeconds}
        variables={[...variables, datetime]}
        editable={editMode}
        otherDashboards={otherDashboards}
        onDelete={() => deletePanelDraft(p, i)}
        onEdit={() => setEditingPanel(p)}
        onDuplicate={() => duplicatePanelDraft(p)}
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
          {editMode ? (
            <>
              <Button size="sm" variant="secondary" onClick={() => exitEditMode(false)}>
                Cancel
              </Button>
              <Button size="sm" disabled={saving || !dirty} onClick={commitDraft}>
                {saving ? "Saving…" : "Save"}
              </Button>
            </>
          ) : (
            <Button size="sm" variant="secondary" onClick={() => setEditParam({ edit: true })}>
              <Edit className="size-3.5" />
            </Button>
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
            {panels.map((p, i) => (
              <div key={p.id} style={{ height: p.h * 40 }}>
                {renderCard(p, i)}
              </div>
            ))}
          </div>
        ) : (
          <GridLayout
            width={width}
            layout={panels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 3, minH: 4 }))}
            gridConfig={{ cols: 12, rowHeight: 40, margin: [8, 8], containerPadding: [0, 0] }}
            dragConfig={{ enabled: editMode, handle: ".drag-handle" }}
            resizeConfig={{ enabled: editMode }}
            positionStrategy={positionStrategy}
            onLayoutChange={handleLayoutChange}
          >
            {panels.map((p, i) => (
              <div key={p.id}>{renderCard(p, i)}</div>
            ))}
          </GridLayout>
        )}
      </div>

      {adding && (
        <AddPanelModal variables={[...variables, datetime]} onAdd={handleAddPanel} onClose={() => setAdding(false)} />
      )}
      {editingPanel && (
        <EditPanelModal
          panel={editingPanel}
          variables={[...variables, datetime]}
          onClose={() => setEditingPanel(null)}
          onSave={handleEditPanelSave}
        />
      )}
      <ConfirmDialog
        open={confirmDiscard}
        onOpenChange={setConfirmDiscard}
        title="Discard unsaved changes?"
        description="Your edits to this dashboard's panels haven't been saved. Leaving now will discard them."
        confirmLabel="Discard"
        destructive
        onConfirm={() => {
          setConfirmDiscard(false);
          exitEditMode(true);
        }}
      />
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
