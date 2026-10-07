"use client";

import { useState } from "react";
import { toast } from "sonner";
import {
  ArrowDownWideNarrow,
  ArrowUpNarrowWide,
  Blocks,
  ChevronDown,
  EyeOff,
  IdCard,
  Info,
  ListChecks,
  Lock,
  PanelTopClose,
  Tag,
  VenetianMask,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import { usePermission } from "@/hooks/permission";
import { widgetIcons, widgets, type Widget } from "@/lib/data/widgets";
import { selectOptions } from "@/lib/introspect/heuristics";
import type { ColumnOptionEntry, ColumnOverride, ColumnOverridePatch, SchemaDetail } from "@/lib/types";
import type { SortDirection } from "./use-grid-state";
import { ColumnInfoDialog } from "./column-info-dialog";
import { ColumnLabelDialog } from "./column-label-dialog";
import { ColumnOptionsDialog } from "./column-options-dialog";
import { useColumnPatch } from "./use-column-patch";
import type { ColumnMeta, TableMeta } from "./use-table-meta";

const AUTO_WIDGET: Widget = "auto";

const WIDGET_CHOICES: Widget[] = [
  AUTO_WIDGET,
  ...widgets.filter((widget) => widget !== AUTO_WIDGET).toSorted((a, b) => a.localeCompare(b)),
];

interface ColumnHeaderMenuProps {
  meta: TableMeta;
  schemaMeta: SchemaDetail | undefined;
  column: ColumnMeta;
  override: ColumnOverride | undefined;
  sortDirection: SortDirection | null;
  onSort(direction: SortDirection | null): void;
}

export function ColumnHeaderMenu({ meta, schemaMeta, column, override, sortDirection, onSort }: ColumnHeaderMenuProps) {
  const permission = usePermission();
  const patchColumn = useColumnPatch(meta, override);
  const [infoOpen, setInfoOpen] = useState(false);
  const [labelOpen, setLabelOpen] = useState(false);
  const [draftOptions, setDraftOptions] = useState<ColumnOptionEntry[] | null>(null);

  const name = column.col.name;
  const nativeOptions = selectOptions(meta.table, column.col);
  const customOptions = override?.options ?? [];
  const hasOptions = column.widget === "select";
  const isVirtual = override?.extra.virtual ?? false;

  function save(change: ColumnOverridePatch): Promise<void> {
    return patchColumn(name, override ? change : { redacted: column.redacted, ...change });
  }

  function patch(change: ColumnOverridePatch) {
    save(change).catch((e) => toast.error(e instanceof Error ? e.message : String(e)));
  }

  async function closeOptions() {
    const changed = draftOptions && JSON.stringify(draftOptions) !== JSON.stringify(customOptions);
    if (changed) {
      try {
        await save({ options: draftOptions.length > 0 ? draftOptions : null });
      } catch (e) {
        toast.error(e instanceof Error ? e.message : String(e));
        return;
      }
    }
    setDraftOptions(null);
  }

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon-xs"
              aria-label={`Options for ${column.label}`}
              className="absolute top-1/2 right-2 z-3 -translate-y-1/2 opacity-0 group-hover/head:opacity-100 focus-visible:opacity-100 data-popup-open:opacity-100 [@media(hover:none)]:opacity-100"
              onClick={(e) => e.stopPropagation()}
            />
          }
        >
          <ChevronDown />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-48">
          <DropdownMenuItem onClick={() => setInfoOpen(true)}>
            <Info /> Column info
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem checked={sortDirection === "asc"} onCheckedChange={(checked) => onSort(checked ? "asc" : null)}>
            <ArrowUpNarrowWide /> Sort ascending
          </DropdownMenuCheckboxItem>
          <DropdownMenuCheckboxItem checked={sortDirection === "desc"} onCheckedChange={(checked) => onSort(checked ? "desc" : null)}>
            <ArrowDownWideNarrow /> Sort descending
          </DropdownMenuCheckboxItem>
          {permission.canManage && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={() => setLabelOpen(true)}>
                <Tag /> Set label…
              </DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>
                  <Blocks /> Widget
                </DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="max-h-72 overflow-y-auto">
                  <DropdownMenuRadioGroup
                    value={override?.widget ?? AUTO_WIDGET}
                    onValueChange={(value) => patch({ widget: value === AUTO_WIDGET ? null : value })}
                  >
                    {WIDGET_CHOICES.map((widget) => {
                      const Icon = widgetIcons[widget];
                      return (
                        <DropdownMenuRadioItem key={widget} value={widget}>
                          {Icon && <Icon />} {widget}
                        </DropdownMenuRadioItem>
                      );
                    })}
                  </DropdownMenuRadioGroup>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              {hasOptions && (
                <DropdownMenuItem onClick={() => setDraftOptions(customOptions)}>
                  <ListChecks /> Options{customOptions.length > 0 ? ` (${customOptions.length})` : ""}…
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <DropdownMenuCheckboxItem
                checked={override?.hidden ?? false}
                onCheckedChange={(hidden) => patch({ hidden })}
                closeOnClick={false}
              >
                <EyeOff /> Hidden
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={override?.hiddenInGrid ?? false}
                onCheckedChange={(hiddenInGrid) => patch({ hiddenInGrid })}
                closeOnClick={false}
              >
                <PanelTopClose /> Hidden in grid
              </DropdownMenuCheckboxItem>
              <DropdownMenuCheckboxItem
                checked={override?.showOnCard ?? false}
                onCheckedChange={(showOnCard) => patch({ showOnCard })}
                closeOnClick={false}
              >
                <IdCard /> Show on card
              </DropdownMenuCheckboxItem>
              {!isVirtual && (
                <DropdownMenuCheckboxItem
                  checked={override?.readonly ?? false}
                  onCheckedChange={(readonly) => patch({ readonly })}
                  closeOnClick={false}
                >
                  <Lock /> Read-only
                </DropdownMenuCheckboxItem>
              )}
              <DropdownMenuCheckboxItem
                checked={override?.redacted ?? column.redacted}
                onCheckedChange={(redacted) => patch({ redacted })}
                closeOnClick={false}
              >
                <VenetianMask /> Redacted
              </DropdownMenuCheckboxItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {infoOpen && <ColumnInfoDialog meta={meta} schemaMeta={schemaMeta} column={column} onClose={() => setInfoOpen(false)} />}

      {labelOpen && <ColumnLabelDialog column={column} onSave={(label) => save({ label })} onClose={() => setLabelOpen(false)} />}

      <ColumnOptionsDialog
        column={draftOptions ? { id: override?.id ?? name, name, nativeOptions, customOptions: draftOptions } : null}
        connection={meta.connection}
        schema={meta.schema}
        table={meta.table.name}
        onOpenChange={(open) => !open && closeOptions()}
        onChange={setDraftOptions}
      />
    </>
  );
}
