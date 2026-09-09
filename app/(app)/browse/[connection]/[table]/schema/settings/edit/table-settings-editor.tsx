"use client";

// Edit mode of the Settings tab: the table-level override.
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { saveOverride } from "@/components/browse/save-override";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/chip";
import { ChipSelect } from "@/components/ui/chip-select";
import { Switch } from "@/components/ui/switch";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import { ColumnsSelect } from "@/components/browse/columns-select";
import type { TableMeta } from "@/components/browse/use-table-meta";
import type { TableOverride } from "@/lib/types";
import { SettingsList, type SettingId, type SettingRow } from "../setting-rows";

interface TableSettingsEditorProps {
  meta: TableMeta;
  tableOverrides: TableOverride[];
  // See ColumnOverridesEditor — resync trigger only, never the pattern text.
  scope: "schema" | "pattern";
  saveSchema: string;
  onSaved: () => void;
  // Leave edit mode — after a save, or on cancel, discarding the draft.
  onDone: () => void;
}

export function TableSettingsEditor({
  meta,
  tableOverrides,
  scope,
  saveSchema,
  onSaved,
  onDone,
}: TableSettingsEditorProps) {
  const tableOv = resolveTableOverride(tableOverrides, meta.connectionId, saveSchema, meta.table.name);

  const [tableLabel, setTableLabel] = useState(tableOv?.label ?? "");
  const [displayCol, setDisplayCol] = useState(tableOv?.displayColumn ?? "");
  const [hidden, setHidden] = useState(tableOv?.hidden ?? false);
  const [searchable, setSearchable] = useState(tableOv?.searchable ?? true);
  const [defaultSort, setDefaultSort] = useState(tableOv?.defaultSort ?? "");
  const [defaultSortDir, setDefaultSortDir] = useState<"asc" | "desc">(tableOv?.defaultSortDir ?? "desc");
  // Not meta.table.primaryKey.length: a saved pretend-PK is overlaid onto that,
  // so the picker would vanish the moment one was set.
  const hasRealKey = meta.hasRealKey;
  const [pkCols, setPkCols] = useState<string[]>(tableOv?.primaryKey ?? []);
  const [tags, setTags] = useState<string[]>(tableOv?.tags ?? []);
  const knownTags = useTags();

  useEffect(() => {
    setTableLabel(tableOv?.label ?? "");
    setDisplayCol(tableOv?.displayColumn ?? "");
    setHidden(tableOv?.hidden ?? false);
    setSearchable(tableOv?.searchable ?? true);
    setDefaultSort(tableOv?.defaultSort ?? "");
    setDefaultSortDir(tableOv?.defaultSortDir ?? "desc");
    setPkCols(tableOv?.primaryKey ?? []);
    setTags(tableOv?.tags ?? []);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);

  async function save() {
    await saveOverride({
      kind: "table",
      connectionId: meta.connectionId,
      schema: saveSchema,
      table: meta.table.name,
      hidden,
      displayColumn: displayCol || null,
      label: tableLabel || null,
      primaryKey: !hasRealKey && pkCols.length ? pkCols : null,
      searchable,
      defaultSort: defaultSort || null,
      defaultSortDir: defaultSort ? defaultSortDir : null,
      tags,
    });
    onSaved();
  }

  const rows: Partial<Record<SettingId, SettingRow>> = {
    label: {
      content: <Input value={tableLabel} placeholder={meta.label} onChange={(e) => setTableLabel(e.target.value)} />,
    },
    displayColumn: {
      hint: "Used for FK labels",
      content: (
        <ColumnsSelect
          items={meta.table.columns}
          value={meta.table.columns.find((c) => c.name === displayCol) ?? null}
          onChange={(col) => setDisplayCol(col?.name ?? "")}
          placeholder={`auto (${meta.displayColumn})`}
          className="w-full"
        />
      ),
    },
    sidebar: {
      content: (
        <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          <Switch size="sm" checked={!hidden} onCheckedChange={(on) => setHidden(!on)} />
          {hidden ? "hidden" : "visible"}
        </label>
      ),
    },
    search: {
      hint: "⌘K, on by default",
      content: (
        <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          <Switch size="sm" checked={searchable} onCheckedChange={setSearchable} />
          {searchable ? "included" : "excluded"}
        </label>
      ),
    },
    defaultSort: {
      hint: "Unset falls back to the last date/timestamp column, newest first",
      content: (
        <div className="flex items-center gap-2 flex-wrap">
          <ColumnsSelect
            items={meta.table.columns}
            value={meta.table.columns.find((c) => c.name === defaultSort) ?? null}
            onChange={(col) => setDefaultSort(col?.name ?? "")}
            placeholder="auto"
            className="flex-1 min-w-40"
          />
          <Chip active={defaultSortDir === "asc"} onClick={() => setDefaultSortDir("asc")}>
            Asc
          </Chip>
          <Chip active={defaultSortDir === "desc"} onClick={() => setDefaultSortDir("desc")}>
            Desc
          </Chip>
          {defaultSort && (
            <Button variant="ghost" size="sm" onClick={() => setDefaultSort("")}>
              <X className="size-3.5" /> Clear
            </Button>
          )}
        </div>
      ),
    },
    tags: {
      content: <TagsInput value={tags} onChange={setTags} suggestions={knownTags} placeholder="e.g. pii, hot-path…" />,
    },
  };

  if (!hasRealKey) {
    rows.configuredKey = {
      hint: "No declared key — pick columns to make row editing possible",
      content: (
        <ChipSelect
          multiple
          items={meta.table.columns.map((c) => c.name)}
          getKey={(name) => name}
          getTitle={(name, active) => (active ? `Remove ${name} from the key` : `Add ${name} to the key`)}
          value={pkCols}
          onChange={setPkCols}
        />
      ),
    };
  }

  return (
    <>
      <SettingsList rows={rows} />

      <div className="flex items-center gap-2 mt-3">
        <Button
          onClick={async () => {
            await save();
            onDone();
          }}
        >
          Save settings
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </>
  );
}
