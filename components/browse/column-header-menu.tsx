"use client";

import { useState } from "react";
import { ArrowDownWideNarrow, ArrowUpNarrowWide, ChevronDown, Info, KeyRound, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { usePermission } from "@/hooks/permission";
import type { ColumnOverride, SchemaDetail } from "@/lib/types";
import type { SortDirection } from "./use-grid-state";
import { ColumnInfoDialog } from "./column-info-dialog";
import { ColumnSettingsDialog } from "./column-settings-dialog";
import { useTableKey } from "./table-key";
import type { ColumnMeta, TableMeta } from "./use-table-meta";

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
  const [infoOpen, setInfoOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const tableKey = useTableKey(meta);
  const name = column.col.name;
  const key = meta.table.primaryKey;
  const isKey = key.includes(name);

  async function toggleKey() {
    const next = isKey ? key.filter((c) => c !== name) : [...key, name];
    const error = next.length === 0 ? await tableKey.clearKey() : await tableKey.setKey(next);
    if (error) toast.error(error);
    else toast.success(next.length === 0 ? "Key removed" : `Key: ${next.join(", ")}`);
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
              {!meta.hasRealKey && (
                <DropdownMenuItem disabled={tableKey.saving} onClick={toggleKey}>
                  <KeyRound /> {isKey ? "Remove from key" : key.length > 0 ? "Add to key" : "Use as key"}
                </DropdownMenuItem>
              )}
              <DropdownMenuItem onClick={() => setSettingsOpen(true)}>
                <Settings /> Settings
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>

      {infoOpen && <ColumnInfoDialog meta={meta} schemaMeta={schemaMeta} column={column} onClose={() => setInfoOpen(false)} />}

      {settingsOpen && <ColumnSettingsDialog meta={meta} column={column} override={override} onClose={() => setSettingsOpen(false)} />}
    </>
  );
}
