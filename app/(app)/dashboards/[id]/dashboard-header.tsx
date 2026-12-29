"use client";

import type { DashboardView, DateRangeVariable, WithPermissionSet } from "@/lib/types";
import type { RefreshSecondsPatch } from "@/lib/types/dashboard";
import Link from "next/link";
import { ChevronDown, ClipboardPaste, Copy, Edit, Loader2, Plus, Rows3, Settings2, Undo2 } from "lucide-react";
import { usePermission } from "@/hooks/permission";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/button";
import { DashboardPinButton } from "@/components/charts/dashboard-pin-button";
import { useDashboardsHref } from "@/components/charts/hooks";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { ButtonGroup } from "@/components/ui/button-group";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import type { DashboardEditor, VariablePatch } from "./hooks";

interface DuplicateButtonProps {
  onClick(): void;
}

function DuplicateButton({ onClick }: DuplicateButtonProps) {
  return (
    <Button size="sm" variant="secondary" aria-label="Duplicate this dashboard" title="Duplicate this dashboard" onClick={onClick}>
      <Copy className="size-3.5" />
    </Button>
  );
}

interface AddMenuProps {
  onAddPanel(): void;
  onAddRow(): void;
  onPastePanel(): void;
}

function AddMenu({ onAddPanel, onAddRow, onPastePanel }: AddMenuProps) {
  return (
    <ButtonGroup className="print:hidden">
      <Button size="sm" variant="secondary" onClick={onAddPanel}>
        <Plus className="size-3.5" /> Add panel
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger render={<Button size="icon-sm" variant="secondary" aria-label="More to add" title="More to add" />}>
          <ChevronDown className="size-3.5" />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem onClick={onAddRow}>
            <Rows3 className="size-3.5" /> Add row
          </DropdownMenuItem>
          <DropdownMenuItem onClick={onPastePanel}>
            <ClipboardPaste className="size-3.5" /> Paste panel
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </ButtonGroup>
  );
}

interface ViewActionsProps {
  dashboardId: string;
  editor: DashboardEditor;
}

function ViewActions({ dashboardId, editor }: ViewActionsProps) {
  return (
    <ButtonGroup className="print:hidden">
      <Button
        size="sm"
        variant="secondary"
        aria-label="Dashboard settings"
        title="Dashboard settings"
        nativeButton={false}
        render={<Link href={`/dashboards/${dashboardId}/settings`} />}
      >
        <Settings2 className="size-3.5" />
      </Button>
      <Button
        size="sm"
        variant="secondary"
        aria-label="Edit this dashboard"
        title="Edit this dashboard"
        disabled={editor.opening}
        onClick={editor.open}
      >
        {editor.opening ? <Loader2 className="size-3.5 animate-spin" /> : <Edit className="size-3.5" />}
      </Button>
    </ButtonGroup>
  );
}

interface EditActionsProps {
  editor: DashboardEditor;
  canDuplicate: boolean;
  onDuplicate(): void;
}

function EditActions({ editor, canDuplicate, onDuplicate }: EditActionsProps) {
  const { saving, dirty, layoutDirty, discard, cancel, save } = editor;
  return (
    <ButtonGroup className="print:hidden">
      {canDuplicate && <DuplicateButton onClick={onDuplicate} />}
      <Button
        size="sm"
        variant="secondary"
        aria-label="Discard draft"
        title="Discard draft and go back to the saved dashboard"
        disabled={saving || !layoutDirty}
        onClick={discard}
      >
        <Undo2 className="size-3.5" />
      </Button>
      <Button size="sm" variant="secondary" onClick={cancel}>
        Cancel
      </Button>
      <Button size="sm" disabled={saving || !dirty} onClick={save}>
        {saving ? "Saving…" : "Save"}
      </Button>
    </ButtonGroup>
  );
}

export interface DashboardHeaderProps extends AddMenuProps {
  dash: WithPermissionSet<DashboardView>;
  datetime: DateRangeVariable;
  editor: DashboardEditor;
  onDatetimeChange(patch: VariablePatch): void;
  onPatch(fields: RefreshSecondsPatch): void;
  onDuplicate(): void;
}

export function DashboardHeader({
  dash,
  datetime,
  editor,
  onDatetimeChange,
  onPatch,
  onDuplicate,
  onAddPanel,
  onAddRow,
  onPastePanel,
}: DashboardHeaderProps) {
  const dashboardsHref = useDashboardsHref();
  const { canEdit } = usePermission();
  const canChange = dash.permissions.has("edit");
  return (
    <>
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
            {editor.hasDatetime && <VariableValueControl variable={datetime} dashboardId={dash.id} onChange={onDatetimeChange} />}
            {canChange && (
              <AutoRefreshSelect
                className="border-input dark:border-input print:hidden"
                value={(dash.refreshSeconds ?? 0) * 1000}
                onChange={(ms) => onPatch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
              />
            )}
          </ButtonGroup>
          {editor.editMode && <AddMenu onAddPanel={onAddPanel} onAddRow={onAddRow} onPastePanel={onPastePanel} />}
          {canEdit && !canChange && (
            <ButtonGroup className="print:hidden">
              <DuplicateButton onClick={onDuplicate} />
            </ButtonGroup>
          )}
          {canChange && !editor.editMode && <ViewActions dashboardId={dash.id} editor={editor} />}
          {editor.editMode && <EditActions editor={editor} canDuplicate={canEdit} onDuplicate={onDuplicate} />}
        </ButtonGroup>
      </div>
    </>
  );
}
