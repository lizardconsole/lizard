"use client";

import type {
  DashboardRow,
  DashboardVariable,
  DashboardView,
  DateRangeVariable,
  DashboardLiveMessage,
  FetchedDashboard,
  FetchedPanel,
  LivePanelMessage,
  Panel,
  PanelDraft,
  VariableView,
} from "@/lib/types";
import type { TimeRange } from "@/lib/date";
import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { focusManager, useQuery, useQueryClient } from "@tanstack/react-query";
import type { Layout } from "react-grid-layout";
import { toast, type ExternalToast } from "sonner";
import { z } from "zod";
import { useDashboard } from "@/components/charts/hooks";
import { useConfirm } from "@/hooks/alert";
import { createLocalStorage } from "@/hooks/localstorage";
import { createQuerySchema } from "@/hooks/query-schema";
import { useInterval } from "@/hooks/timer";
import { usePageVisible } from "@/hooks/visibility";
import { config } from "@/config/client";
import { usePanelQuery } from "@/lib/dashboard/panel";
import { parsePanelExport } from "@/lib/dashboard-export";
import { clampPanelSize, nextPanelPosition } from "@/lib/dashboard-layout";
import { appendRow, insertPanelInRow, removeRow, restoreRow, type GridState } from "@/lib/dashboard-rows";
import { isEqual } from "@/lib/is-equal";
import { isSamePanelQuery } from "@/lib/query-target";
import { EMPTY_ARRAY } from "@/lib/empty";
import { request } from "@/lib/request";
import { dashboardRowSchema } from "@/lib/schemas/dashboard";
import { panelSchema } from "@/lib/schemas/block-spec";
import { v7 } from "@/lib/uuid";
import {
  applySearchParamsToDatetime,
  applySearchParamsToVariables,
  clearedVariable,
  DATETIME_VARIABLE_NAME,
  defaultDatetimeVariable,
  dependentVariableNames,
  referencedVariableNames,
  referencesVariable,
  variableValues,
  withDatetimeInSearchParams,
  withVariablesInSearchParams,
  withVariableValues,
} from "@/lib/dashboard-variables";
import { detectDatetimeDefaultChange, movePanels, moveRows, variablesChanged, variablesToPersist } from "./edit-session";

const draftPanelSchema = z.object({ id: z.string(), dashboardId: z.string() }).and(panelSchema);

const dashboardDraftSchema = z.object({
  base: z.string(),
  panels: z.array(draftPanelSchema),
  rows: z.array(dashboardRowSchema),
});

const useDashboardDraft = createLocalStorage((dashboardId: string) => `dashboard.drafts.${dashboardId}`, dashboardDraftSchema.nullable(), {
  default: null,
});

export type VariablePatch = Partial<VariableView>;

interface VariablesState {
  variables: VariableView[];
  datetime: DateRangeVariable;
}

interface LocalVariablesState {
  base: VariablesState;
  current: VariablesState;
}

export interface DashboardVariablesControls extends VariablesState {
  updateVar(name: string, patch: VariablePatch): void;
  updateDatetime(patch: Partial<DateRangeVariable>): void;
}

function withDependentsCleared(variables: VariableView[], changed: string): VariableView[] {
  const dependents = dependentVariableNames(changed, variables);
  if (dependents.size === 0) return variables;
  return variables.map((v) => (dependents.has(v.name) ? clearedVariable(v) : v));
}

export function useDashboardVariables(dash: Pick<DashboardView, "variables" | "options"> | undefined): DashboardVariablesControls {
  const router = useRouter();
  const searchParams = useSearchParams();
  const base = useMemo(
    (): VariablesState => ({
      variables: dash ? applySearchParamsToVariables(dash.variables, searchParams) : [],
      datetime: applySearchParamsToDatetime(defaultDatetimeVariable(dash?.options.datetimeDefault), searchParams),
    }),
    [dash, searchParams],
  );
  const [local, setLocal] = useState<LocalVariablesState | null>(null);
  const state = local?.base === base ? local.current : base;

  function commit(next: VariablesState) {
    setLocal({ base, current: next });
    const params = withDatetimeInSearchParams(
      withVariablesInSearchParams(new URLSearchParams(searchParams), next.variables, dash?.variables ?? []),
      next.datetime,
      defaultDatetimeVariable(dash?.options.datetimeDefault),
    );
    router.replace(`?${params}`, { scroll: false });
  }

  function patchedVariables(variables: VariableView[], name: string, patch: VariablePatch): VariableView[] {
    const patched = variables.map((v) => (v.name === name ? ({ ...v, ...patch } as VariableView) : v));
    return withDependentsCleared(patched, name);
  }

  function updateVar(name: string, patch: VariablePatch) {
    commit({ ...state, variables: patchedVariables(state.variables, name, patch) });
  }

  function updateDatetime(patch: Partial<DateRangeVariable>) {
    commit({
      datetime: { ...state.datetime, ...patch },
      variables: withDependentsCleared([...state.variables, state.datetime], state.datetime.name).filter(
        (v) => v.name !== state.datetime.name,
      ),
    });
  }

  return { ...state, updateVar, updateDatetime };
}

const useEditParams = createQuerySchema({ edit: z.coerce.boolean(), panel: z.uuid().optional() });

interface DashboardOptionsPatch {
  rows: DashboardRow[];
  datetimeDefault?: TimeRange;
}

interface DashboardContentBody {
  panels: Omit<Panel, "dashboardId">[];
  options: DashboardOptionsPatch;
  baseVersionId: number | null;
  variables?: DashboardVariable[];
}

export interface DashboardEditorOptions extends VariablesState {
  dash: FetchedDashboard;
  sortedPanels: FetchedPanel[];
}

export interface DashboardEditor {
  editMode: boolean;
  opening: boolean;
  saving: boolean;
  dirty: boolean;
  layoutDirty: boolean;
  panels: Panel[];
  rows: DashboardRow[];
  usesSavedData(panel: Panel): boolean;
  editingPanel: Panel | null;
  liveVariables: DashboardVariable[];
  hasDatetime: boolean;
  setPanels(update: (panels: Panel[]) => Panel[]): void;
  setRows(update: (rows: DashboardRow[]) => DashboardRow[]): void;
  currentSession(): number;
  open(): void;
  openPanel(id: string): void;
  closePanel(): void;
  discard(): Promise<void>;
  cancel(): Promise<void>;
  save(): Promise<void>;
}

export function useDashboardEditor({ dash, sortedPanels, variables, datetime }: DashboardEditorOptions): DashboardEditor {
  const qc = useQueryClient();
  const [saving, setSaving] = useState(false);
  const confirmDiscard = useConfirm({
    description: "Your edits to this dashboard's panels haven't been saved. Leaving now will discard them.",
    confirmLabel: "Discard",
    destructive: true,
  });

  const [{ edit: editModeParam, panel: editingPanelId }, setEditParam] = useEditParams();
  const opening = editModeParam && dash.permissions.has("edit");
  const definition = useQuery({ ...useDashboard.definition(dash.id), enabled: opening });
  const definitionReady = definition.isSuccess && !definition.isFetching;
  const savedVariables = definition.data?.variables ?? EMPTY_ARRAY;
  const savedPanels = useMemo(() => (definition.data?.panels ?? []).toSorted((a, b) => a.y - b.y || a.x - b.x), [definition.data?.panels]);
  const savedRows = useMemo(() => definition.data?.options.rows ?? [], [definition.data?.options.rows]);
  const savedById = useMemo(() => new Map(savedPanels.map((p) => [p.id, p])), [savedPanels]);
  const viewRows = useMemo(() => dash.options.rows ?? [], [dash.options.rows]);

  const [draftPanels, setDraftPanels] = useState<Panel[] | null>(null);
  const [draftRows, setDraftRows] = useState<DashboardRow[] | null>(null);
  const [storedDraft, setStoredDraft] = useDashboardDraft(dash.id);
  const draftBase = useMemo(() => JSON.stringify({ panels: savedPanels, rows: savedRows }), [savedPanels, savedRows]);
  const editMode = opening && draftPanels !== null;

  const session = useRef(0);
  const sessionBase = useRef("");
  const baseVersionId = useRef<number | null>(null);

  function usesSavedData(panel: Panel): boolean {
    const saved = savedById.get(panel.id);
    if (!saved || !isSamePanelQuery(saved, panel)) return false;
    return isEqual(saved.spec.view, panel.spec.view);
  }

  function startFresh() {
    setDraftPanels(savedPanels);
    setDraftRows(savedRows);
  }

  function closeDraft() {
    setDraftPanels(null);
    setDraftRows(null);
  }

  useEffect(() => {
    if (opening && definitionReady && draftPanels === null) {
      session.current++;
      baseVersionId.current = definition.data.versionId;
      sessionBase.current = draftBase;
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
    if (!opening && draftPanels !== null) closeDraft();
  }, [opening, definitionReady]);

  useEffect(() => {
    if (!opening || draftPanels !== null || definition.isFetching || !definition.error) return;
    toast.error(definition.error.message || "Couldn't open the editor");
    setEditParam({ edit: null, panel: null });
  }, [opening, definition.isFetching, definition.error]);

  const panels = useMemo(() => (editMode ? (draftPanels ?? []) : []), [editMode, draftPanels]);
  const rows = editMode ? (draftRows ?? savedRows) : viewRows;
  const liveVariables = useMemo(() => withVariableValues(savedVariables, variableValues(variables)), [savedVariables, variables]);
  const usesDatetimeToken = useMemo(() => {
    if (editMode) return panels.some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME));
    return sortedPanels.some((p) => p.dependsOn.has(DATETIME_VARIABLE_NAME));
  }, [editMode, panels, sortedPanels]);
  const hasDatetime = dash.options.showDatetime || usesDatetimeToken;

  const variablesDirty = editMode && variablesChanged(savedVariables, liveVariables);
  const datetimeDefault = hasDatetime ? detectDatetimeDefaultChange(datetime, dash.options.datetimeDefault) : null;
  const layoutDirty = draftPanels !== null && !(isEqual(draftPanels, savedPanels) && isEqual(draftRows ?? savedRows, savedRows));
  const dirty = editMode && (layoutDirty || variablesDirty || datetimeDefault !== null);

  useEffect(() => {
    if (!editMode || draftPanels === null) return;
    if (!layoutDirty) {
      if (storedDraft) setStoredDraft.remove();
      return;
    }
    setStoredDraft({ base: sessionBase.current, panels: draftPanels, rows: draftRows ?? savedRows });
  }, [draftPanels, draftRows]);

  useEffect(() => {
    if (!dirty) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [dirty]);

  async function discard() {
    const confirmed = await confirmDiscard("Discard draft?", {
      description: "Your unsaved panel and row changes will be lost. You'll stay in edit mode.",
    });
    if (!confirmed) return;
    setStoredDraft.remove();
    startFresh();
  }

  async function cancel() {
    if (dirty && !(await confirmDiscard("Discard unsaved changes?"))) return;
    setStoredDraft.remove();
    closeDraft();
    setEditParam({ edit: null, panel: null });
  }

  async function save() {
    if (!draftPanels) return;
    setSaving(true);
    try {
      const body: DashboardContentBody = {
        panels: draftPanels.map(({ id, title, connections, spec, x, y, w, h }) => ({ id, title, connections, spec, x, y, w, h })),
        options: { rows: draftRows ?? savedRows },
        baseVersionId: baseVersionId.current,
      };
      if (datetimeDefault) body.options.datetimeDefault = datetimeDefault;
      if (variablesDirty) body.variables = variablesToPersist(savedVariables, liveVariables);
      await request.put(`/api/dashboards/${dash.id}/content`, body);
      setStoredDraft.remove();
      const changedPanels = draftPanels.filter((p) => !usesSavedData(p)).map((p) => p.id);
      await useDashboard.invalidate(qc, dash.id, { panels: changedPanels });
      closeDraft();
      setEditParam({ edit: null, panel: null });
      toast("Dashboard saved");
    } catch (e) {
      toast.error((e as Error).message || "Couldn't save changes");
      await useDashboard.invalidate(qc, dash.id);
    } finally {
      setSaving(false);
    }
  }

  return {
    editMode,
    opening,
    saving,
    dirty,
    layoutDirty,
    panels,
    rows,
    usesSavedData,
    editingPanel: panels.find((p) => p.id === editingPanelId) ?? null,
    liveVariables,
    hasDatetime,
    setPanels: (update) => setDraftPanels((prev) => prev && update(prev)),
    setRows: (update) => setDraftRows((prev) => prev && update(prev)),
    currentSession: () => session.current,
    open: () => setEditParam({ edit: true }),
    openPanel: (id) => setEditParam({ panel: id }),
    closePanel: () => setEditParam({ panel: null }),
    discard,
    cancel,
    save,
  };
}

function withPanels(dash: DashboardView, saved: LivePanelMessage): DashboardView {
  const panels = new Map(dash.panels.map((p) => [p.id, p]));
  const locked = new Set(dash.lockedPanelIds);
  for (const panel of saved.panels) {
    panels.set(panel.id, panel);
    locked.delete(panel.id);
  }
  for (const id of saved.removed) {
    panels.delete(id);
    locked.delete(id);
  }
  return { ...dash, panels: [...panels.values()], lockedPanelIds: [...locked, ...saved.lockedPanelIds] };
}

export function useDashboardRefresh(refreshSeconds: number | null): void {
  const qc = useQueryClient();
  const [spread] = useState(Math.random);
  const seconds = refreshSeconds ?? 0;
  const jitter = spread * Math.min(seconds * 200, config.PANEL_REFRESH_MAX_JITTER);

  useInterval(
    () => {
      if (focusManager.isFocused()) void usePanelQuery.refetchActive(qc);
    },
    { delay: seconds * 1000 + jitter, enabled: seconds > 0 },
  );
}

interface DashboardLiveOptions {
  enabled: boolean;
}

export function useDashboardLive(id: string, { enabled }: DashboardLiveOptions): void {
  const qc = useQueryClient();
  const visible = usePageVisible();

  useEffect(() => {
    if (!enabled || !visible) return;
    const controller = new AbortController();
    const view = { queryKey: useDashboard.key(id), exact: true };
    void qc.refetchQueries({ ...view, stale: true }, { cancelRefetch: false });

    (async () => {
      for await (const message of request.sse<DashboardLiveMessage>(`/api/dashboards/${id}/live`, { signal: controller.signal })) {
        if (message.type === "dashboard" || qc.isFetching(view) > 0) {
          void useDashboard.invalidate(qc, id);
          continue;
        }
        useDashboard.update(qc, id, (dash) => withPanels(dash, message));
      }
    })();

    return () => {
      controller.abort();
      void qc.invalidateQueries({ ...view, refetchType: "none" });
    };
  }, [enabled, visible, id, qc]);
}

export interface PanelActionsOptions {
  dashboardId: string;
  variables: VariableView[];
  editor: DashboardEditor;
}

export interface PanelActions {
  addPanel(added: PanelDraft, rowId: string | null): void;
  updatePanel(id: string, edited: PanelDraft): void;
  duplicatePanel(id: string): void;
  deletePanel(id: string): void;
  pastePanel(rowId: string | null): Promise<void>;
  addRow(): void;
  renameRow(id: string, title: string): void;
  deleteRow(row: DashboardRow, withPanels: boolean): void;
  applyLayout(layout: Layout): void;
}

export function usePanelActions({ dashboardId, variables, editor }: PanelActionsOptions): PanelActions {
  const { editMode, panels, rows, setPanels, setRows, currentSession } = editor;
  const latestGrid = useRef<GridState>({ rows, panels });
  latestGrid.current = { rows, panels };

  function insertPanel(panel: Panel, rowId: string | null) {
    if (!rowId) {
      setPanels((prev) => [...prev, panel]);
      return;
    }
    const next = insertPanelInRow({ rows, panels }, rowId, panel);
    setRows(() => next.rows);
    setPanels(() => next.panels);
  }

  function addPanel(added: PanelDraft, rowId: string | null) {
    insertPanel({ id: v7(), dashboardId, ...added, ...nextPanelPosition({ rows, panels }) }, rowId);
  }

  function updatePanel(id: string, edited: PanelDraft) {
    setPanels((prev) => prev.map((p) => (p.id === id ? { ...p, ...edited } : p)));
  }

  function duplicatePanel(id: string) {
    const panel = panels.find((p) => p.id === id);
    if (!panel) return;
    const { x, y } = nextPanelPosition({ rows, panels });
    insertPanel({ ...panel, id: v7(), title: `${panel.title} (copy)`, x, y }, null);
    toast(`Duplicated "${panel.title}"`);
  }

  function deletePanel(id: string) {
    const index = panels.findIndex((p) => p.id === id);
    const panel = panels[index];
    if (!panel) return;
    const session = currentSession();
    setPanels((prev) => prev.filter((p) => p.id !== id));
    toast(`Deleted panel "${panel.title}"`, {
      action: {
        label: "Undo",
        onClick: () => {
          if (session !== currentSession()) return;
          setPanels((prev) => (prev.some((p) => p.id === id) ? prev : prev.toSpliced(index, 0, panel)));
        },
      },
    });
  }

  function insertPastedPanel(text: string, rowId: string | null): boolean {
    const copied = parsePanelExport(text);
    if (!copied) return false;
    const { title, connections, spec } = copied;
    const { x, y } = nextPanelPosition({ rows, panels });
    insertPanel({ id: v7(), dashboardId, title, connections, spec, x, y, ...clampPanelSize(copied) }, rowId);
    const known = new Set([...variables.map((v) => v.name), DATETIME_VARIABLE_NAME]);
    const missing = referencedVariableNames(spec.query.sql).filter((name) => !known.has(name));
    const options: ExternalToast = {};
    if (missing.length > 0) {
      const tokens = missing.map((name) => `\${${name}}`).join(", ");
      options.description = `This dashboard has no ${tokens} variable — add it in settings or the panel won't get a value.`;
    }
    toast(`Pasted "${title}"`, options);
    return true;
  }

  async function pastePanel(rowId: string | null) {
    let text: string;
    try {
      text = await navigator.clipboard.readText();
    } catch {
      toast.error("Couldn't read the clipboard — allow clipboard access, or press ⌘V / Ctrl+V on the dashboard");
      return;
    }
    if (!insertPastedPanel(text, rowId)) toast("The clipboard doesn't contain a copied panel");
  }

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

  function addRow() {
    const next = appendRow({ rows, panels }, "New row");
    setRows(() => next.rows);
  }

  function renameRow(id: string, title: string) {
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, title } : r)));
  }

  function deleteRow(row: DashboardRow, withPanels: boolean) {
    const session = currentSession();
    const next = removeRow({ rows, panels }, row.id, withPanels);
    const kept = new Set(next.panels.map((p) => p.id));
    const removed = panels.filter((p) => !kept.has(p.id));
    setRows(() => next.rows);
    setPanels(() => next.panels);
    toast(`Deleted row "${row.title || "Untitled row"}"`, {
      description: withPanels ? "Its panels were deleted too." : "Its panels are still here.",
      action: {
        label: "Undo",
        onClick: () => {
          if (session !== currentSession()) return;
          const restored = restoreRow(latestGrid.current, row, removed);
          setRows(() => restored.rows);
          setPanels(() => restored.panels);
        },
      },
    });
  }

  function applyLayout(layout: Layout) {
    if (!editMode) return;
    setPanels((prev) => movePanels(prev, layout));
    setRows((prev) => moveRows(prev, layout));
  }

  return { addPanel, updatePanel, duplicatePanel, deletePanel, pastePanel, addRow, renameRow, deleteRow, applyLayout };
}
