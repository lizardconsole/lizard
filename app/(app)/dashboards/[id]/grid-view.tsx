"use client";

import { usePermission } from "@/hooks/permission";
import type { RefreshSecondsPatch } from "@/lib/types/dashboard";
import type { CreatedResponse } from "@/lib/types/route";
import { useState, useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from "react";
import Link from "next/link";
import { z } from "zod";
import { createQuerySchema } from "@/hooks/query-schema";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Settings2, Plus, Copy, Edit, Rows3, ChevronDown, ClipboardPaste, Undo2 } from "lucide-react";
import type { Dashboard, DashboardRow, DashboardVariable, Panel, PanelDraft } from "@/lib/types";
import type { TimeRange } from "@/lib/date";
import { request } from "@/lib/request";
import { DashboardPinButton } from "@/components/charts/dashboard-pin-button";
import { appendRow, hiddenPanelIds, insertPanelInRow, panelsInRow, removeRow, rowLayoutId } from "@/lib/dashboard-rows";
import { PanelCard } from "./panel-card";
import { SavedPanel } from "./saved-panel";
import type { DashboardPanelProps } from "./base-panel";
import { RowHeader } from "./row-header";
import { useDashboardDraft, usePrefetchWhenIdle } from "./hooks";
import { AddPanelModal } from "./add-panel-modal";
import { EditPanelModal } from "./edit-panel-modal";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useConfirm } from "@/hooks/alert";
import { usePref } from "@/hooks/pref";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { referencesVariable, referencedVariableNames, DATETIME_VARIABLE_NAME } from "@/lib/dashboard-variables";
import { DashboardSaveDialog } from "../dashboard-save-dialog";
import { variablesChanged, variablesToPersist, detectDatetimeDefaultChange } from "./edit-session";
import { v7 } from "@/lib/uuid";
import { cn } from "@/lib/utils";
import { EMPTY_OBJECT } from "@/lib/empty";
import { useDashboardsHref } from "@/components/charts/hooks";
import { parsePanelExport } from "@/lib/dashboard-export";
import { DASHBOARD_GRID_COLUMNS, MAX_PANEL_HEIGHT } from "@/lib/dashboard-layout";

const MIN_PANEL_HEIGHT = 3;

const PRINT_PAGE_WIDTH_PX = 980;

const PRINT_GRID_CLASS =
  "print:w-(--print-width) print:[zoom:var(--print-zoom)] print:[&_.react-grid-layout]:grid! print:[&_.react-grid-layout]:h-auto! print:[&_.react-grid-layout]:grid-cols-12 print:[&_.react-grid-layout]:auto-rows-[40px] print:[&_.react-grid-layout]:gap-2";

const PRINT_ITEM_CLASS =
  "print:relative! print:inset-auto! print:transform-none! print:w-auto! print:h-auto! print:break-inside-avoid print:[grid-column:var(--print-col)/span_var(--print-span)] print:[grid-row:var(--print-row)/span_var(--print-rows)]";

interface GridItem {
  key: string;
  x: number;
  y: number;
  w: number;
  height: number;
  node: ReactNode;
}

interface PanelSize {
  w: number;
  h: number;
}

interface DashboardOptionsPatch {
  rows?: DashboardRow[];
  datetimeDefault?: TimeRange;
}

function clampPanelSize(w: number, h: number): PanelSize {
  return {
    w: Math.min(DASHBOARD_GRID_COLUMNS, Math.max(1, Math.round(w))),
    h: Math.min(MAX_PANEL_HEIGHT, Math.max(MIN_PANEL_HEIGHT, Math.round(h))),
  };
}

const useEditParams = createQuerySchema({ edit: z.coerce.boolean(), panel: z.uuid().optional() });

interface GridDashboardViewProps {
  dash: Dashboard;
  sortedPanels: Panel[];
  variables: DashboardVariable[];
  datetime: DashboardVariable;
  updateVar(name: string, patch: Partial<DashboardVariable>): void;
  updateDatetime(patch: Partial<DashboardVariable>): void;
  onCrossFilter(field: string, value: string): void;
  onTimeRangeSelect(from: string, to: string): void;
  onPatch(fields: RefreshSecondsPatch): void;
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
}: GridDashboardViewProps) {
  const qc = useQueryClient();
  const dashboardsHref = useDashboardsHref();
  const { canEdit } = usePermission();
  const canChange = dash.canEdit ?? false;
  const lockedIds = useMemo(() => new Set(dash.lockedPanelIds ?? []), [dash.lockedPanelIds]);
  const savedSpecs = useMemo(() => new Map(sortedPanels.map((p) => [p.id, p.spec])), [sortedPanels]);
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
  const editMode = editModeParam && canChange;
  const [draftPanels, setDraftPanels] = useState<Panel[] | null>(null);
  const savedRows = useMemo(() => dash.options.rows ?? [], [dash.options.rows]);
  const [draftRows, setDraftRows] = useState<DashboardRow[] | null>(null);

  const [rowCollapsePrefs, setRowCollapsePrefs] = usePref<Record<string, boolean>>(`dashboard.rows.collapsed.${dash.id}`, EMPTY_OBJECT);
  const [storedDraft, setStoredDraft] = useDashboardDraft(dash.id);
  const draftBase = useMemo(() => JSON.stringify({ panels: sortedPanels, rows: savedRows }), [sortedPanels, savedRows]);

  function startFresh() {
    setDraftPanels(sortedPanels);
    setDraftRows(savedRows);
  }

  const editSession = useRef(0);
  const baseVersionId = useRef<number | null>(null);
  useEffect(() => {
    if (editMode && draftPanels === null) {
      editSession.current++;
      baseVersionId.current = dash.versionId ?? null;
      if (storedDraft?.base === draftBase) {
        setDraftPanels(storedDraft.panels);
        setDraftRows(storedDraft.rows);
        toast("Restored your unsaved changes", {
          id: `dashboard-draft-${dash.id}`,
          action: {
            label: "Discard",
            onClick: () => {
              setStoredDraft.remove();
              startFresh();
            },
          },
        });
      } else {
        if (storedDraft) {
          setStoredDraft.remove();
          toast("Your unsaved changes were dropped: this dashboard was saved since you made them", { id: `dashboard-draft-${dash.id}` });
        }
        startFresh();
      }
    }
    if (!editMode && draftPanels !== null) {
      setDraftPanels(null);
      setDraftRows(null);
    }
  }, [editMode]);

  const panels = editMode && draftPanels !== null ? draftPanels : sortedPanels;
  const editingPanel = editMode && editingPanelId ? (panels.find((p) => p.id === editingPanelId) ?? null) : null;
  const rows = editMode ? (draftRows ?? savedRows) : savedRows;
  const usesDatetimeToken = useMemo(() => panels.some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME)), [panels]);
  const hasDatetime = dash.options.showDatetime || usesDatetimeToken;
  const variablesDirty = editMode && variablesChanged(dash.variables, variables);
  const datetimeDefaultCandidate = hasDatetime ? detectDatetimeDefaultChange(datetime, dash.options.datetimeDefault) : null;
  const layoutDirty =
    draftPanels !== null &&
    (JSON.stringify(draftPanels) !== JSON.stringify(sortedPanels) || JSON.stringify(draftRows ?? savedRows) !== JSON.stringify(savedRows));
  const dirty = editMode && (layoutDirty || variablesDirty || datetimeDefaultCandidate !== null);

  useEffect(() => {
    if (!editMode || draftPanels === null) return;
    if (!layoutDirty) {
      if (storedDraft) setStoredDraft.remove();
      return;
    }
    setStoredDraft({ base: draftBase, panels: draftPanels, rows: draftRows ?? savedRows });
  }, [draftPanels, draftRows]);

  const isRowCollapsed = (row: DashboardRow) => !editMode && (rowCollapsePrefs[row.id] ?? row.collapsed);

  const toggleRow = (row: DashboardRow) => {
    if (!editMode) setRowCollapsePrefs({ ...rowCollapsePrefs, [row.id]: !isRowCollapsed(row) });
  };

  const updateRowDraft = (rowId: string, patch: Partial<DashboardRow>) =>
    setDraftRows((prev) => (prev ?? []).map((r) => (r.id === rowId ? { ...r, ...patch } : r)));

  const hiddenIds = useMemo(
    () => (editMode ? new Set<string>() : hiddenPanelIds(rows, panels, (row) => rowCollapsePrefs[row.id] ?? row.collapsed)),
    [editMode, rows, panels, rowCollapsePrefs],
  );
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

  async function discardDraft() {
    if (
      !(await confirmDiscard("Discard draft?", {
        description: "Your unsaved panel and row changes will be lost. You'll stay in edit mode.",
      }))
    )
      return;
    setStoredDraft.remove();
    startFresh();
  }

  const exitEditMode = async (discardIfDirty: boolean) => {
    if (dirty && !discardIfDirty && !(await confirmDiscard("Discard unsaved changes?"))) return;
    setStoredDraft.remove();
    setDraftPanels(null);
    setEditParam({ edit: null, panel: null });
  };

  const { width, mounted, containerRef, measureWidth } = useContainerWidth({ measureBeforeMount: true });
  const prefetch = usePrefetchWhenIdle();
  const [placed, setPlaced] = useState<Layout>([]);
  const placedSignature = useRef("");

  useEffect(() => {
    if (dash) measureWidth();
  }, [dash, measureWidth]);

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
    const index = (draftPanels ?? []).findIndex((x) => x.id === p.id);
    const session = editSession.current;
    setDraftPanels((prev) => (prev ?? []).filter((x) => x.id !== p.id));
    toast(`Deleted panel "${p.title}"`, {
      action: {
        label: "Undo",
        onClick: () => {
          if (session !== editSession.current) return;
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

  const deleteRowDraft = (row: DashboardRow, withPanels: boolean) => {
    const before = { rows: draftRows ?? savedRows, panels: draftPanels ?? [] };
    const session = editSession.current;
    const next = removeRow(before, row.id, withPanels);
    setDraftRows(next.rows);
    setDraftPanels(next.panels);
    toast(`Deleted row "${row.title || "Untitled row"}"`, {
      description: withPanels ? "Its panels were deleted too." : "Its panels are still here.",
      action: {
        label: "Undo",
        onClick: () => {
          if (session !== editSession.current) return;
          setDraftRows(before.rows);
          setDraftPanels(before.panels);
        },
      },
    });
  };

  const handleAddPanel = (draft: PanelDraft) => {
    const panel: Panel = { id: v7(), dashboardId: dash.id, ...draft, ...nextDraftPos() };
    if (addingToRow) {
      const next = insertPanelInRow({ rows, panels }, addingToRow, panel);
      setDraftRows(next.rows);
      setDraftPanels(next.panels);
      return;
    }
    setDraftPanels((prev) => [...(prev ?? []), panel]);
  };

  const handleEditPanelSave = (draft: PanelDraft) => {
    if (!editingPanel) return;
    const id = editingPanel.id;
    setDraftPanels((prev) => (prev ?? []).map((p) => (p.id === id ? { ...p, ...draft } : p)));
  };

  const duplicatePanelDraft = (p: Panel) => {
    setDraftPanels((prev) => [
      ...(prev ?? []),
      {
        id: v7(),
        dashboardId: dash.id,
        title: `${p.title} (copy)`,
        connections: p.connections,
        spec: p.spec,
        ...nextDraftPos(),
        w: p.w,
        h: p.h,
      },
    ]);
    toast(`Duplicated "${p.title}"`);
  };

  const insertPastedPanel = (text: string, rowId: string | null): boolean => {
    const copied = parsePanelExport(text);
    if (!copied) return false;
    const { x, y } = nextDraftPos();
    const panel: Panel = {
      id: v7(),
      dashboardId: dash.id,
      title: copied.title,
      connections: copied.connections,
      spec: copied.spec,
      x,
      y,
      ...clampPanelSize(copied.w, copied.h),
    };
    if (rowId) {
      const next = insertPanelInRow({ rows, panels }, rowId, panel);
      setDraftRows(next.rows);
      setDraftPanels(next.panels);
    } else {
      setDraftPanels((prev) => [...(prev ?? []), panel]);
    }
    const known = new Set([...variables.map((v) => v.name), DATETIME_VARIABLE_NAME]);
    const missing = referencedVariableNames(copied.spec.query.sql).filter((name) => !known.has(name));
    toast(`Pasted "${copied.title}"`, {
      ...(missing.length > 0 && {
        description: `This dashboard has no ${missing.map((name) => `\${${name}}`).join(", ")} variable — add it in settings or the panel won't get a value.`,
      }),
    });
    return true;
  };

  const pastePanelFromClipboard = async (rowId: string | null) => {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      toast.error("Couldn't read the clipboard — allow clipboard access, or press ⌘V / Ctrl+V on the dashboard");
      return;
    }
    if (!insertPastedPanel(text, rowId)) toast("The clipboard doesn't contain a copied panel");
  };

  const insertPastedPanelRef = useRef(insertPastedPanel);
  insertPastedPanelRef.current = insertPastedPanel;
  useEffect(() => {
    if (!editMode) return;
    const onPaste = (e: ClipboardEvent) => {
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      if (e.target instanceof Element && e.target.closest("input, textarea, [contenteditable], .cm-editor")) return;
      const text = e.clipboardData?.getData("text/plain");
      if (text && insertPastedPanelRef.current(text, null)) e.preventDefault();
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, [editMode]);

  const commitDraft = async () => {
    if (!draftPanels) return;
    setSaving(true);
    try {
      const options: DashboardOptionsPatch = { rows: draftRows ?? savedRows };
      if (datetimeDefaultCandidate) options.datetimeDefault = datetimeDefaultCandidate;
      await request.put(`/api/dashboards/${dash.id}/content`, {
        panels: draftPanels.map((p) => ({
          id: p.id,
          title: p.title,
          connections: p.connections,
          spec: p.spec,
          x: p.x,
          y: p.y,
          w: p.w,
          h: p.h,
        })),
        options,
        baseVersionId: baseVersionId.current,
        ...(variablesDirty && { variables: variablesToPersist(dash.variables, variables) }),
      });
      setStoredDraft.remove();
      await qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
      setDraftPanels(null);
      setDraftRows(null);
      setEditParam({ edit: null, panel: null });
      toast("Dashboard saved");
    } catch (e) {
      toast.error((e as Error).message || "Couldn't save changes");
      await qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
    } finally {
      setSaving(false);
    }
  };

  const renderCard = (p: Panel) => {
    const props: DashboardPanelProps = {
      panel: p,
      locked: lockedIds.has(p.id),
      refreshSeconds: dash.refreshSeconds,
      variables: [...variables, datetime],
      editable: editMode,
      prefetch,
      onDelete: () => deletePanelDraft(p),
      onEdit: () => setEditParam({ panel: p.id }),
      onDuplicate: () => duplicatePanelDraft(p),
      onCrossFilter,
      onTimeRangeSelect: hasDatetime ? onTimeRangeSelect : undefined,
    };
    const saved = savedSpecs.get(p.id) === p.spec;
    return saved ? <SavedPanel {...props} dashboardId={dash.id} /> : <PanelCard {...props} />;
  };

  const renderRow = (row: DashboardRow) => (
    <RowHeader
      row={row}
      collapsed={isRowCollapsed(row)}
      panelCount={panelsInRow(rows, panels, row).length}
      editable={editMode}
      onToggle={() => toggleRow(row)}
      onRename={(title) => updateRowDraft(row.id, { title })}
      onStartCollapsedChange={(collapsed) => updateRowDraft(row.id, { collapsed })}
      onAddPanel={() => {
        setAddingToRow(row.id);
        setAdding(true);
      }}
      onPastePanel={() => pastePanelFromClipboard(row.id)}
      onDelete={(withPanels) => deleteRowDraft(row, withPanels)}
    />
  );

  const items: GridItem[] = [
    ...rows.map((r) => ({ key: rowLayoutId(r.id), x: 0, y: r.y, w: DASHBOARD_GRID_COLUMNS, node: renderRow(r), height: 1 })),
    ...visiblePanels.map((p) => ({ key: p.id, x: p.x, y: p.y, w: p.w, node: renderCard(p), height: p.h })),
  ].sort((a, b) => a.y - b.y || a.x - b.x);

  const placedById = new Map(placed.map((l) => [String(l.i), l]));
  const printPlacement = (item: GridItem): CSSProperties => {
    const at = placedById.get(item.key) ?? { x: item.x, y: item.y, w: item.w, h: item.height };
    return { "--print-col": at.x + 1, "--print-span": at.w, "--print-row": at.y + 1, "--print-rows": at.h } as CSSProperties;
  };

  const onLayoutChange = (next: Layout) => {
    const signature = next.map((l) => `${l.i}:${l.x},${l.y},${l.w},${l.h}`).join("|");
    if (signature !== placedSignature.current) {
      placedSignature.current = signature;
      setPlaced(next);
    }
    handleLayoutChange(next);
  };

  const layout = useMemo<Layout>(
    () => [
      ...visiblePanels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 1, minH: MIN_PANEL_HEIGHT })),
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
        className="print:hidden"
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: dashboardsHref }, { label: dash.name }]}
      />
      <div className="flex items-center gap-1 mb-1 flex-wrap">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        <span className="print:hidden">
          <DashboardPinButton dashboardId={dash.id} pinned={!!dash.pinned} variant="ghost" size="icon-sm" />
        </span>
        <span className="flex-1" />
        <ButtonGroup className="flex-wrap justify-end">
          <ButtonGroup>
            {(dash.options.showDatetime || usesDatetimeToken) && <VariableValueControl variable={datetime} onChange={updateDatetime} />}
            {canChange && (
              <AutoRefreshSelect
                className="print:hidden"
                value={(dash.refreshSeconds ?? 0) * 1000}
                onChange={(ms) => onPatch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
              />
            )}
          </ButtonGroup>
          {editMode && (
            <>
              <ButtonGroup className="print:hidden">
                <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                  <Plus className="size-3.5" /> Add panel
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger render={<Button size="icon-sm" variant="secondary" aria-label="More to add" title="More to add" />}>
                    <ChevronDown className="size-3.5" />
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem onClick={handleAddRow}>
                      <Rows3 className="size-3.5" /> Add row
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => pastePanelFromClipboard(null)}>
                      <ClipboardPaste className="size-3.5" /> Paste panel
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </ButtonGroup>
            </>
          )}
          {canEdit && !canChange && (
            <Button
              size="sm"
              variant="secondary"
              className="print:hidden"
              aria-label="Duplicate this dashboard"
              title="Duplicate this dashboard"
              onClick={() => setDuplicating(true)}
            >
              <Copy className="size-3.5" />
            </Button>
          )}
          {canChange && !editMode && (
            <ButtonGroup className="print:hidden">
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
              <Button
                size="sm"
                variant="secondary"
                aria-label="Edit this dashboard"
                title="Edit this dashboard"
                onClick={() => setEditParam({ edit: true })}
              >
                <Edit className="size-3.5" />
              </Button>
            </ButtonGroup>
          )}
          {editMode && (
            <ButtonGroup className="print:hidden">
              {canEdit && (
                <Button
                  size="sm"
                  variant="secondary"
                  aria-label="Duplicate this dashboard"
                  title="Duplicate this dashboard"
                  onClick={() => setDuplicating(true)}
                >
                  <Copy className="size-3.5" />
                </Button>
              )}
              <Button
                size="sm"
                variant="secondary"
                aria-label="Discard draft"
                title="Discard draft and go back to the saved dashboard"
                disabled={saving || !layoutDirty}
                onClick={discardDraft}
              >
                <Undo2 className="size-3.5" />
              </Button>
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
            <div key={v.name} className="flex min-w-0 max-w-full items-center gap-1.5">
              <span className="shrink-0 whitespace-nowrap text-[12px] text-muted-foreground">{v.label || v.name}</span>
              <VariableValueControl
                variable={v}
                variables={[...variables, datetime]}
                dashboardId={dash.id}
                onChange={(patch) => updateVar(v.name, patch)}
              />
            </div>
          ))}
        </div>
      )}

      <div
        ref={containerRef}
        className={cn(editMode ? undefined : "rgl-view", PRINT_GRID_CLASS)}
        style={{ "--print-width": `${width}px`, "--print-zoom": Math.min(1, PRINT_PAGE_WIDTH_PX / Math.max(width, 1)) } as CSSProperties}
      >
        {!mounted ? null : stacked ? (
          <div className="space-y-2">
            {items.map((item) => (
              <div key={item.key} className="print:break-inside-avoid" style={{ height: item.height * 40 }}>
                {item.node}
              </div>
            ))}
          </div>
        ) : (
          <GridLayout
            width={width}
            layout={layout}
            gridConfig={{ cols: DASHBOARD_GRID_COLUMNS, rowHeight: 40, margin: [8, 8], containerPadding: [0, 0] }}
            dragConfig={{ enabled: editMode, handle: ".drag-handle" }}
            resizeConfig={{ enabled: editMode }}
            onLayoutChange={onLayoutChange}
          >
            {items.map((item) => (
              <div key={item.key} className={PRINT_ITEM_CLASS} style={printPlacement(item)}>
                {item.node}
              </div>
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
        submitLabel="Duplicate"
        onSubmit={async ({ name, tags, shared, teams }) => {
          const body = await request.post<CreatedResponse>(`/api/dashboards/${dash.id}/duplicate`, { name, tags, shared, teams });
          qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
          window.location.href = `/dashboards/${body.id}?edit=true`;
        }}
      />
    </div>
  );
}
