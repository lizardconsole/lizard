"use client";

import { useState } from "react";
import { ChevronDown, ChevronRight, ClipboardPaste, GripVertical, Plus, Settings2, Trash2 } from "lucide-react";
import type { DashboardRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Dialog } from "@/components/dialog";

interface RowHeaderProps {
  row: DashboardRow;
  panelCount: number;
  editable: boolean;
  onToggle(): void;
  onRename(title: string): void;
  onAddPanel(): void;
  onPastePanel(): void;
  onDelete(): void;
}

export function RowHeader({ row, panelCount, editable, onToggle, onRename, onAddPanel, onPastePanel, onDelete }: RowHeaderProps) {
  const [options, setOptions] = useState(false);
  const Chevron = row.collapsed ? ChevronRight : ChevronDown;
  return (
    <div className="flex items-center gap-1.5 h-full w-full min-w-0">
      {editable && (
        <span
          className="drag-handle shrink-0 cursor-grab active:cursor-grabbing print:hidden"
          style={{ color: "var(--muted-foreground-faint)", touchAction: "none" }}
          aria-label="Drag to move row"
        >
          <GripVertical className="size-3.5" />
        </span>
      )}
      <button type="button" className="flex items-center gap-1.5 min-w-0 cursor-pointer" aria-expanded={!row.collapsed} onClick={onToggle}>
        <Chevron className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground)" }} />
        <span className="text-[13px] font-medium truncate">{row.title || "Untitled row"}</span>
        {row.collapsed && panelCount > 0 && (
          <span className="text-[12px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
            {panelCount} {panelCount === 1 ? "panel" : "panels"}
          </span>
        )}
      </button>
      <span className="h-px flex-1 min-w-4" style={{ background: "var(--border)" }} />
      {editable && (
        <span className="contents print:hidden">
          {!row.collapsed && (
            <>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Add a panel to ${row.title || "this row"}`}
                title="Add a panel to this row"
                onClick={onAddPanel}
              >
                <Plus className="size-3.5" />
              </Button>
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Paste a panel into ${row.title || "this row"}`}
                title="Paste a copied panel into this row"
                onClick={onPastePanel}
              >
                <ClipboardPaste className="size-3.5" />
              </Button>
            </>
          )}
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Options for row ${row.title}`}
            title="Row options"
            onClick={() => setOptions(true)}
          >
            <Settings2 className="size-3.5" />
          </Button>
          <Button variant="ghost" size="icon-xs" aria-label={`Delete row ${row.title}`} title="Delete row" onClick={onDelete}>
            <Trash2 className="size-3.5" />
          </Button>
        </span>
      )}

      <Dialog
        open={options}
        onOpenChange={setOptions}
        title="Row options"
        size="sm"
        footer={
          <Button size="sm" onClick={() => setOptions(false)}>
            Done
          </Button>
        }
      >
        <div className="space-y-4">
          <div>
            <label className="label" htmlFor={`row-title-${row.id}`}>
              Title
            </label>
            <Input
              id={`row-title-${row.id}`}
              value={row.title}
              placeholder="Untitled row"
              autoFocus
              onChange={(e) => onRename(e.target.value)}
            />
          </div>
          <label className="flex items-center justify-between gap-2" htmlFor={`row-expanded-${row.id}`}>
            <span className="label">Start expanded</span>
            <Switch id={`row-expanded-${row.id}`} checked={!row.collapsed} onCheckedChange={onToggle} />
          </label>
        </div>
      </Dialog>
    </div>
  );
}
