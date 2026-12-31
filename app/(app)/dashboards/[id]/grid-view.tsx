"use client";

import type { DashboardRow, FetchedPanel, Panel, PanelLayoutItem } from "@/lib/types";
import type { RefreshSecondsPatch } from "@/lib/types/dashboard";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { usePref } from "@/hooks/pref";
import { copyText } from "@/lib/clipboard";
import { toPanelExport } from "@/lib/dashboard-export";
import { hiddenPanelIds, panelsInRow } from "@/lib/dashboard-rows";
import { EMPTY_OBJECT } from "@/lib/empty";
import { request } from "@/lib/request";
import { AddPanelModal } from "./add-panel-modal";
import type { DashboardPanelProps } from "./base-panel";
import { DashboardFilters } from "./dashboard-filters";
import { DashboardGrid } from "./dashboard-grid";
import { DashboardHeader } from "./dashboard-header";
import { DuplicateDashboardDialog } from "./duplicate-dashboard-dialog";
import { EditPanelModal } from "./edit-panel-modal";
import {
  useDashboardEditor,
  useDashboardLive,
  useDashboardRefresh,
  usePanelActions,
  type DashboardEditorOptions,
  type VariablePatch,
} from "./hooks";
import { PanelCard } from "./panel-card";
import { RowHeader } from "./row-header";
import { SavedPanel } from "./saved-panel";

interface AddPanelTarget {
  rowId: string | null;
}

async function copyPanel(dashboardId: string, panelId: string): Promise<void> {
  try {
    const panel = await request<Panel>(`/api/dashboards/${dashboardId}/panels/${panelId}`);
    await copyText(toPanelExport.json(panel));
    toast(`Copied "${panel.title}" — paste it into any dashboard`);
  } catch (e) {
    toast.error((e as Error).message || "Couldn't copy the panel");
  }
}

interface GridDashboardViewProps extends DashboardEditorOptions {
  updateVar(name: string, patch: VariablePatch): void;
  updateDatetime(patch: VariablePatch): void;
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
  const editor = useDashboardEditor({ dash, sortedPanels, variables, datetime });
  const actions = usePanelActions({ dashboardId: dash.id, variables, editor });
  const { editMode, rows, editingPanel, usesSavedData, liveVariables, hasDatetime } = editor;
  useDashboardLive(dash.id, { enabled: !editMode });
  useDashboardRefresh(dash.refreshSeconds);
  const [addingTo, setAddingTo] = useState<AddPanelTarget | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  const [collapsed, setCollapsed] = usePref<Record<string, boolean>>(`dashboard.${dash.id}.rows.collapsed`, EMPTY_OBJECT);

  const canChange = dash.permissions.has("edit");
  const lockedIds = useMemo(() => new Set(dash.lockedPanelIds), [dash.lockedPanelIds]);
  const viewById = useMemo(() => new Map(sortedPanels.map((p) => [p.id, p])), [sortedPanels]);
  const draftById = useMemo(() => new Map(editor.panels.map((p) => [p.id, p])), [editor.panels]);
  const panels: PanelLayoutItem[] = editMode ? editor.panels : sortedPanels;
  const visiblePanels = useMemo(() => {
    if (editMode) return panels;
    const hidden = hiddenPanelIds(rows, panels, (row) => !!collapsed[row.id]);
    return panels.filter((p) => !hidden.has(p.id));
  }, [editMode, rows, panels, collapsed]);

  const modalVariables = hasDatetime ? [...liveVariables, datetime] : liveVariables;

  function cardProps(id: string): Omit<DashboardPanelProps, "panel"> {
    return {
      locked: lockedIds.has(id),
      editable: editMode,
      onCopy: canChange ? () => copyPanel(dash.id, id) : undefined,
      onDelete: () => actions.deletePanel(id),
      onEdit: () => editor.openPanel(id),
      onDuplicate: () => actions.duplicatePanel(id),
      onCrossFilter,
      onTimeRangeSelect: hasDatetime ? onTimeRangeSelect : undefined,
    };
  }

  function renderSaved(panel: FetchedPanel) {
    return (
      <SavedPanel
        {...cardProps(panel.id)}
        panel={panel}
        variables={hasDatetime ? [...variables, datetime] : variables}
        dashboardId={dash.id}
      />
    );
  }

  function renderPanel({ id }: PanelLayoutItem) {
    const view = viewById.get(id);
    const draft = draftById.get(id);
    if (!draft) return view && renderSaved(view);
    if (view && usesSavedData(draft)) return renderSaved({ ...draft, dependsOn: view.dependsOn, revision: view.revision });
    return <PanelCard {...cardProps(id)} panel={draft} variables={[...liveVariables, datetime]} />;
  }

  function renderRow(row: DashboardRow) {
    return (
      <RowHeader
        row={row}
        collapsed={!editMode && !!collapsed[row.id]}
        panelCount={panelsInRow(rows, panels, row).length}
        editable={editMode}
        onToggle={() => {
          if (!editMode) setCollapsed({ ...collapsed, [row.id]: !collapsed[row.id] });
        }}
        onRename={(title) => actions.renameRow(row.id, title)}
        onAddPanel={() => setAddingTo({ rowId: row.id })}
        onPastePanel={() => actions.pastePanel(row.id)}
        onDelete={(withPanels) => actions.deleteRow(row, withPanels)}
      />
    );
  }

  return (
    <div>
      <DashboardHeader
        dash={dash}
        datetime={datetime}
        editor={editor}
        onDatetimeChange={updateDatetime}
        onPatch={onPatch}
        onDuplicate={() => setDuplicating(true)}
        onAddPanel={() => setAddingTo({ rowId: null })}
        onAddRow={actions.addRow}
        onPastePanel={() => actions.pastePanel(null)}
      />
      <DashboardFilters dashboardId={dash.id} variables={variables} datetime={datetime} onChange={updateVar} />
      <DashboardGrid
        rows={rows}
        panels={visiblePanels}
        editable={editMode}
        renderRow={renderRow}
        renderPanel={renderPanel}
        onLayoutChange={actions.applyLayout}
      />

      {addingTo && (
        <AddPanelModal
          variables={modalVariables}
          onAdd={(added) => actions.addPanel(added, addingTo.rowId)}
          onClose={() => setAddingTo(null)}
        />
      )}
      {editingPanel && (
        <EditPanelModal
          panel={editingPanel}
          variables={modalVariables}
          onClose={editor.closePanel}
          onSave={(edited) => actions.updatePanel(editingPanel.id, edited)}
        />
      )}
      <DuplicateDashboardDialog dash={dash} open={duplicating} onOpenChange={setDuplicating} />
    </div>
  );
}
