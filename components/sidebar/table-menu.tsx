"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Copy, Download, Eye, EyeOff, Tag, Tags } from "lucide-react";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { SCHEMA_TABS } from "@/components/browse/schema-tabs";
import { schemaHref } from "@/components/browse/use-schema-param";
import { saveOverride } from "@/components/browse/save-override";
import { ExportDialog } from "@/components/export-dialog";
import { config } from "@/config/client";
import {
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
} from "@/components/ui/dropdown-menu";
import { Input } from "@/components/ui/input";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import { Button as AsyncButton } from "@/components/button";
import { Dialog } from "@/components/dialog";
import type { TableOverride } from "@/lib/types";

// POST replaces the whole override row, so patching one field has to carry
// the rest of `current` through unchanged.
function withOverridePatch(
  connectionId: string,
  schema: string,
  table: string,
  current: TableOverride | null,
  patch: Partial<TableOverride>,
): TableOverride {
  return {
    connectionId,
    schema,
    table,
    hidden: current?.hidden ?? false,
    displayColumn: current?.displayColumn ?? null,
    label: current?.label ?? null,
    primaryKey: current?.primaryKey ?? null,
    searchable: current?.searchable ?? false,
    defaultSort: current?.defaultSort ?? null,
    defaultSortDir: current?.defaultSortDir ?? null,
    tags: current?.tags ?? [],
    ...patch,
  };
}

interface TableMenuProps {
  connectionId: string;
  connection: string;
  // the real schema name, always defined — the key overrides are saved under
  schemaName: string;
  // already resolved for URLs by the caller — undefined when the engine has none
  schema: string | undefined;
  table: string;
  isView: boolean;
  override: TableOverride | null;
  onSaved: () => void;
}

// Everything reachable for one table. Navigation + export only: the row-level
// mutations (import, new row) live on the table page because they're driven by
// dialog state there, not by a link.
export function TableMenu({
  connectionId,
  connection,
  schemaName,
  schema,
  table,
  isView,
  override,
  onSaved,
}: TableMenuProps) {
  const target = { connection, schema, table };
  const qualified = schema ? `${schema}.${table}` : table;

  const { meta, error: metaError } = useTableMeta(connection, schemaName, table);

  const [current, setCurrent] = useState(override);
  useEffect(() => setCurrent(override), [override]);

  const [labelOpen, setLabelOpen] = useState(false);
  const [label, setLabel] = useState(current?.label ?? "");
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tags, setTags] = useState<string[]>(current?.tags ?? []);
  const knownTags = useTags();
  const [exporting, setExporting] = useState(false);

  const save = async (patch: Partial<TableOverride>): Promise<boolean> => {
    const next = withOverridePatch(connectionId, schemaName, table, current, patch);
    try {
      await saveOverride({ kind: "table", ...next });
      setCurrent(next);
      onSaved();
      return true;
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
      return false;
    }
  };

  const toggleHidden = () => save({ hidden: !current?.hidden });

  const openLabelEditor = () => {
    setLabel(current?.label ?? "");
    setLabelOpen(true);
  };

  const saveLabel = async () => {
    if (await save({ label: label.trim() || null })) setLabelOpen(false);
  };

  const openTagsEditor = () => {
    setTags(current?.tags ?? []);
    setTagsOpen(true);
  };

  const saveTags = async () => {
    if (await save({ tags })) setTagsOpen(false);
  };

  return (
    <>
      <DropdownMenuContent align="start" side="right" className="w-56">
        {/* Base UI requires GroupLabel to sit inside a Group — and the label
            names these navigation entries, so they share one. */}
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">
            {qualified}
            {isView && <span style={{ color: "var(--muted-foreground-faint)" }}> · view</span>}
          </DropdownMenuLabel>

          {/* Schema sections listed flat (no "Schema ›" submenu, which cost a
              hover — a tap, on touch — to reach six short entries), and no
              "Open": clicking the table row this menu hangs off already does. */}
          {SCHEMA_TABS.map(({ seg, label, icon: Icon }) => (
            <DropdownMenuItem key={seg} render={<Link href={schemaHref({ ...target, tab: seg })} />}>
              <Icon className="size-3.5" /> {label}
            </DropdownMenuItem>
          ))}
        </DropdownMenuGroup>

        <DropdownMenuSeparator />
        {config.features.export && (
          <DropdownMenuItem
            disabled={!meta}
            onClick={() => setExporting(true)}
            title={metaError ? `Couldn't load table info: ${metaError.message}` : undefined}
          >
            <Download className="size-3.5" /> Export…
          </DropdownMenuItem>
        )}
        <DropdownMenuItem onClick={() => navigator.clipboard?.writeText(qualified)}>
          <Copy className="size-3.5" /> Copy qualified name
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuItem onClick={openLabelEditor}>
          <Tag className="size-3.5" /> {current?.label ? "Edit label" : "Add label"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={openTagsEditor}>
          <Tags className="size-3.5" /> {current?.tags?.length ? "Edit tags" : "Add tags"}
        </DropdownMenuItem>
        <DropdownMenuItem onClick={toggleHidden}>
          {current?.hidden ? (
            <>
              <Eye className="size-3.5" /> Show
            </>
          ) : (
            <>
              <EyeOff className="size-3.5" /> Hide
            </>
          )}
        </DropdownMenuItem>
      </DropdownMenuContent>

      <Dialog
        open={labelOpen}
        onOpenChange={setLabelOpen}
        title={`Label for ${qualified}`}
        size="sm"
        footer={
          <AsyncButton size="sm" onClick={saveLabel}>
            Save
          </AsyncButton>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            saveLabel();
          }}
        >
          <Input value={label} placeholder={table} autoFocus onChange={(e) => setLabel(e.target.value)} />
        </form>
      </Dialog>

      <Dialog
        open={tagsOpen}
        onOpenChange={setTagsOpen}
        title={`Tags for ${qualified}`}
        size="sm"
        footer={
          <AsyncButton size="sm" onClick={saveTags}>
            Save
          </AsyncButton>
        }
      >
        <TagsInput value={tags} onChange={setTags} suggestions={knownTags} placeholder="e.g. pii, hot-path…" />
      </Dialog>

      {/* No filter/sort context out here, unlike the table page's own Export
          button (which serializes the active view) — currentQuery is empty,
          so this is deliberately the whole table. */}
      {exporting && meta && (
        <ExportDialog
          source={{ kind: "table", meta, visibleColumns: undefined, currentQuery: {} }}
          onClose={() => setExporting(false)}
        />
      )}
    </>
  );
}
