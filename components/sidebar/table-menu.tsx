"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { Copy, Download, Eye, EyeOff, Tag, Tags } from "lucide-react";
import { useTableMeta } from "@/components/browse/use-table-meta";
import { SCHEMA_TABS } from "@/components/browse/schema-tabs";
import { schemaHref, useTableOverrides } from "@/components/browse/hooks";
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
import { useTags } from "@/components/hooks";
import { Button as AsyncButton } from "@/components/button";
import { Dialog } from "@/components/dialog";
import type { TableOverride } from "@/lib/types";
import { useCopy } from "@/hooks/copy";
import { qualifiedName } from "@/lib/utils";

function withOverridePatch(
  connectionId: string,
  schema: string | null,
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
    note: current?.note ?? null,
    primaryKey: current?.primaryKey ?? null,
    searchable: current?.searchable ?? true,
    defaultSort: current?.defaultSort ?? null,
    defaultSortDir: current?.defaultSortDir ?? null,
    tags: current?.tags ?? [],
    ...patch,
  };
}

interface TableMenuProps {
  connectionId: string;
  connection: string;
  schema: string | null;
  table: string;
  isView: boolean;
  onSaved(): void;
}

export function TableMenu({ connectionId, connection, schema, table, isView, onSaved }: TableMenuProps) {
  const target = { connection, schema, table };
  const qualified = qualifiedName(schema, table);

  const { meta, error: metaError } = useTableMeta(connection, schema, table);
  const { table: override, loaded } = useTableOverrides(meta);

  const [current, setCurrent] = useState(override);
  useEffect(() => setCurrent(override), [override]);

  const [labelOpen, setLabelOpen] = useState(false);
  const [label, setLabel] = useState(current?.label ?? "");
  const [tagsOpen, setTagsOpen] = useState(false);
  const [tags, setTags] = useState<string[]>(current?.tags ?? []);
  const knownTags = useTags();
  const [exporting, setExporting] = useState(false);
  const [, copy] = useCopy();

  const save = async (patch: Partial<TableOverride>): Promise<boolean> => {
    const next = withOverridePatch(connectionId, schema, table, current, patch);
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
        <DropdownMenuGroup>
          <DropdownMenuLabel className="truncate">
            {qualified}
            {isView && <span className="text-muted-foreground-faint"> · view</span>}
          </DropdownMenuLabel>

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
        <DropdownMenuItem onClick={() => copy(qualified)}>
          <Copy className="size-3.5" /> Copy qualified name
        </DropdownMenuItem>

        <DropdownMenuSeparator />
        <DropdownMenuItem disabled={!loaded} onClick={openLabelEditor}>
          <Tag className="size-3.5" /> {current?.label ? "Edit label" : "Add label"}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!loaded} onClick={openTagsEditor}>
          <Tags className="size-3.5" /> {current?.tags?.length ? "Edit tags" : "Add tags"}
        </DropdownMenuItem>
        <DropdownMenuItem disabled={!loaded} onClick={toggleHidden}>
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

      {exporting && meta && (
        <ExportDialog
          source={{ kind: "table", meta, visibleColumns: undefined, currentQuery: { sort: undefined } }}
          onClose={() => setExporting(false)}
        />
      )}
    </>
  );
}
