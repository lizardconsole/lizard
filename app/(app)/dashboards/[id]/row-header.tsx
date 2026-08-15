"use client";

// A dashboard row's header — one full-width grid item that folds the panels
// under it away. Rendered by grid-view alongside the panel cards, since it
// lives in the same react-grid-layout layout they do.
//
// Shaped after Grafana's row header: the title is text you click to fold,
// never a live input, in edit mode as much as in read mode. Renaming lives
// behind the cog instead, because the title is the fold control — an input
// sitting there would swallow the click the whole header is for, and would
// also be the one always-focusable field on a page otherwise made of panels.
import { useState } from "react";
import { ChevronDown, ChevronRight, GripVertical, Plus, Settings2, Trash2 } from "lucide-react";
import type { DashboardRow } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Dialog } from "@/components/dialog";

interface RowHeaderProps {
  row: DashboardRow;
  /** How many panels the row is holding — only meaningful while collapsed. */
  panelCount: number;
  editable: boolean;
  onToggle: () => void;
  onRename: (title: string) => void;
  onAddPanel: () => void;
  onDelete: () => void;
}

export function RowHeader({ row, panelCount, editable, onToggle, onRename, onAddPanel, onDelete }: RowHeaderProps) {
  const [options, setOptions] = useState(false);
  const Chevron = row.collapsed ? ChevronRight : ChevronDown;
  return (
    <div className="flex items-center gap-1.5 h-full w-full min-w-0">
      {editable && (
        <span
          className="drag-handle shrink-0 cursor-grab active:cursor-grabbing"
          style={{ color: "var(--muted-foreground-faint)", touchAction: "none" }}
          aria-label="Drag to move row"
        >
          <GripVertical className="size-3.5" />
        </span>
      )}
      {/* Chevron and title are one control, not two: a section heading folds
          when you click it, and splitting the hit area would leave the larger
          half of it inert. */}
      <button
        type="button"
        className="flex items-center gap-1.5 min-w-0 cursor-pointer"
        aria-expanded={!row.collapsed}
        onClick={onToggle}
      >
        <Chevron className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground)" }} />
        <span className="text-[13px] font-medium truncate">{row.title || "Untitled row"}</span>
        {row.collapsed && panelCount > 0 && (
          <span className="text-[12px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
            {panelCount} {panelCount === 1 ? "panel" : "panels"}
          </span>
        )}
      </button>
      {/* Takes the slack, so the header reads as a section rule running out
          to the edge rather than a few controls floating on empty space. */}
      <span className="h-px flex-1 min-w-4" style={{ background: "var(--border)" }} />
      {editable && (
        <>
          {/* The toolbar's Add panel always appends to the bottom of the grid,
              which lands it in the last row. This is how a panel gets into
              this one. Hidden while collapsed: nowhere visible to put it. */}
          {!row.collapsed && (
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Add a panel to ${row.title || "this row"}`}
              title="Add a panel to this row"
              onClick={onAddPanel}
            >
              <Plus className="size-3.5" />
            </Button>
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
          <Button
            variant="ghost"
            size="icon-xs"
            aria-label={`Delete row ${row.title}`}
            title="Delete row"
            onClick={onDelete}
          >
            <Trash2 className="size-3.5" />
          </Button>
        </>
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
      </Dialog>
    </div>
  );
}
