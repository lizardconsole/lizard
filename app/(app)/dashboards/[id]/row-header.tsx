"use client";

import { useState, type KeyboardEvent } from "react";
import { ChevronRight, ClipboardPaste, GripVertical, MoreVertical, Plus, Trash2 } from "lucide-react";
import type { DashboardRow } from "@/lib/types";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const UNTITLED = "Untitled row";

interface RowHeaderProps {
  row: DashboardRow;
  collapsed: boolean;
  panelCount: number;
  editable: boolean;
  onToggle(): void;
  onRename(title: string): void;
  onStartCollapsedChange(collapsed: boolean): void;
  onAddPanel(): void;
  onPastePanel(): void;
  onDelete(withPanels: boolean): void;
}

interface RowTitleEditorProps {
  title: string;
  onRename(title: string): void;
}

function RowTitleEditor({ title, onRename }: RowTitleEditorProps) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(title);

  function commit() {
    setEditing(false);
    if (value !== title) onRename(value);
  }

  function onKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === "Enter") commit();
    if (e.key === "Escape") {
      setValue(title);
      setEditing(false);
    }
  }

  if (editing) {
    return (
      <Input
        value={value}
        autoFocus
        placeholder={UNTITLED}
        aria-label="Row title"
        onChange={(e) => setValue(e.target.value)}
        onBlur={commit}
        onKeyDown={onKeyDown}
        className="h-6 w-64 max-w-full text-sm font-semibold"
      />
    );
  }
  return (
    <button
      type="button"
      title="Rename row"
      onClick={() => {
        setValue(title);
        setEditing(true);
      }}
      className="truncate rounded px-1 -mx-1 text-sm font-semibold hover:bg-muted"
    >
      {title || <span className="text-muted-foreground">{UNTITLED}</span>}
    </button>
  );
}

function RowDivider() {
  return <span className="h-px min-w-4 flex-1 bg-linear-to-r from-primary/40 to-border" />;
}

interface PanelCountProps {
  count: number;
}

function PanelCount({ count }: PanelCountProps) {
  return (
    <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
      {count} {count === 1 ? "panel" : "panels"}
    </span>
  );
}

export function RowHeader({
  row,
  collapsed,
  panelCount,
  editable,
  onToggle,
  onRename,
  onStartCollapsedChange,
  onAddPanel,
  onPastePanel,
  onDelete,
}: RowHeaderProps) {
  const label = row.title || "this row";

  if (!editable) {
    return (
      <button
        type="button"
        aria-expanded={!collapsed}
        onClick={onToggle}
        className="group flex h-full w-full min-w-0 items-end px-1 text-left"
      >
        <span className="flex w-full min-w-0 items-center gap-2">
          <span className="flex size-5 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary transition-colors group-hover:bg-primary/20 print:hidden">
            <ChevronRight className={cn("size-3.5 transition-transform", !collapsed && "rotate-90")} />
          </span>
          <span className="truncate text-sm font-semibold group-hover:text-primary">{row.title || UNTITLED}</span>
          {collapsed && <PanelCount count={panelCount} />}
          <RowDivider />
        </span>
      </button>
    );
  }

  return (
    <div className="group flex h-full w-full min-w-0 items-end px-1">
      <div className="flex w-full min-w-0 items-center gap-2">
        <span
          className="drag-handle flex size-5 shrink-0 cursor-grab touch-none items-center justify-center rounded-full bg-primary/10 text-primary active:cursor-grabbing print:hidden"
          aria-label="Drag to move row"
        >
          <GripVertical className="size-3.5" />
        </span>
        <RowTitleEditor title={row.title} onRename={onRename} />
        {panelCount === 0 && <span className="truncate text-xs text-muted-foreground-faint">Add a panel, or drag one below this bar</span>}
        <RowDivider />
        <span className="flex shrink-0 items-center gap-0.5 print:hidden">
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Add a panel to ${label}`}
            title="Add a panel to this row"
            onClick={onAddPanel}
          >
            <Plus className="size-3.5" />
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" aria-label={`Options for ${label}`} />}>
              <MoreVertical className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuItem onClick={onAddPanel}>
                <Plus className="size-3.5" /> Add panel
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onPastePanel}>
                <ClipboardPaste className="size-3.5" /> Paste panel
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem checked={row.collapsed} onCheckedChange={(checked) => onStartCollapsedChange(checked)}>
                Start collapsed
              </DropdownMenuCheckboxItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" onClick={() => onDelete(false)}>
                <Trash2 className="size-3.5" /> Delete row, keep panels
              </DropdownMenuItem>
              {panelCount > 0 && (
                <DropdownMenuItem variant="destructive" onClick={() => onDelete(true)}>
                  <Trash2 className="size-3.5" /> Delete row and {panelCount} {panelCount === 1 ? "panel" : "panels"}
                </DropdownMenuItem>
              )}
            </DropdownMenuContent>
          </DropdownMenu>
        </span>
      </div>
    </div>
  );
}
