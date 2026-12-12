"use client";

import { useEffect } from "react";
import { X } from "lucide-react";
import { useState } from "@/hooks/immer";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { saveOverride } from "@/components/browse/save-override";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Chip } from "@/components/ui/chip";
import { Switch } from "@/components/ui/switch";
import { TagsInput } from "@/components/ui/tags-input";
import { useTags } from "@/components/use-tags";
import { ColumnsSelect } from "@/components/browse/columns-select";
import { guessKeyColumn, useTableKey } from "@/components/browse/table-key";
import type { TableMeta } from "@/components/browse/use-table-meta";
import type { TableOverride } from "@/lib/types";
import { SettingsList, type SettingId, type SettingRow } from "../setting-rows";

interface TableSettingsEditorProps {
  meta: TableMeta;
  tableOverrides: TableOverride[];
  scope: "schema" | "pattern";
  saveSchema: string;
  onSaved(): void;
  onDone(): void;
}

interface TableSettingsState {
  label: string;
  note: string;
  displayColumn: string;
  hidden: boolean;
  searchable: boolean;
  defaultSort: string;
  defaultSortDir: "asc" | "desc";
  pkCols: string[];
  tags: string[];
}

interface KeyColumnsProps {
  meta: TableMeta;
  value: string[];
  onChange(value: string[]): void;
}

function sameColumns(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((c, i) => c === b[i]);
}

function KeyColumns({ meta, value, onChange }: KeyColumnsProps) {
  const guess = value.length === 0 ? guessKeyColumn(meta.table.name, meta.table.columns) : null;
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex flex-wrap gap-1">
        {meta.table.columns.map((c) => {
          const active = value.includes(c.name);
          return (
            <Chip
              key={c.name}
              active={active}
              title={active ? `Remove ${c.name} from the key` : `Add ${c.name} to the key`}
              onClick={() => onChange(active ? value.filter((v) => v !== c.name) : [...value, c.name])}
            >
              {c.name}
              {c.name === guess && <span style={{ color: "var(--muted-foreground-faint)" }}> · suggested</span>}
            </Chip>
          );
        })}
      </div>
      <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
        {value.length === 0 ? "No key: click the column, or columns, that identify one row." : `Key: ${value.join(", ")}`}
      </p>
    </div>
  );
}

function toState(ov: TableOverride | null): TableSettingsState {
  return {
    label: ov?.label ?? "",
    note: ov?.note ?? "",
    displayColumn: ov?.displayColumn ?? "",
    hidden: ov?.hidden ?? false,
    searchable: ov?.searchable ?? true,
    defaultSort: ov?.defaultSort ?? "",
    defaultSortDir: ov?.defaultSortDir ?? "desc",
    pkCols: ov?.primaryKey ?? [],
    tags: ov?.tags ?? [],
  };
}

export function TableSettingsEditor({ meta, tableOverrides, scope, saveSchema, onSaved, onDone }: TableSettingsEditorProps) {
  const tableOv = resolveTableOverride(tableOverrides, meta.connectionId, saveSchema, meta.table.name);
  const hasRealKey = meta.hasRealKey;

  const [state, setState] = useState<TableSettingsState>(() => toState(tableOv));
  const knownTags = useTags();
  const tableKey = useTableKey(meta);
  const savedKey = tableOv?.primaryKey ?? [];

  useEffect(() => {
    setState((s) => {
      Object.assign(s, toState(tableOv));
    });
  }, [scope]);

  async function save(): Promise<boolean> {
    await saveOverride({
      kind: "table",
      connectionId: meta.connectionId,
      schema: saveSchema,
      table: meta.table.name,
      hidden: state.hidden,
      displayColumn: state.displayColumn || null,
      label: state.label || null,
      note: state.note || null,
      primaryKey: hasRealKey || savedKey.length === 0 ? null : savedKey,
      searchable: state.searchable,
      defaultSort: state.defaultSort || null,
      defaultSortDir: state.defaultSort ? state.defaultSortDir : null,
      tags: state.tags,
    });
    onSaved();
    if (hasRealKey || sameColumns(state.pkCols, savedKey)) return true;
    const error = state.pkCols.length > 0 ? await tableKey.setKey(state.pkCols) : await tableKey.clearKey();
    return error === null;
  }

  const rows: Partial<Record<SettingId, SettingRow>> = {
    label: {
      content: (
        <Input
          value={state.label}
          placeholder={meta.label}
          onChange={(e) =>
            setState((s) => {
              s.label = e.target.value;
            })
          }
        />
      ),
    },
    note: {
      hint: "A short note on what this table is for — shown to anyone customizing it",
      content: (
        <Textarea
          value={state.note}
          placeholder="e.g. one row per completed checkout, joins to orders"
          onChange={(e) =>
            setState((s) => {
              s.note = e.target.value;
            })
          }
          rows={2}
        />
      ),
    },
    displayColumn: {
      hint: "Used for FK labels",
      content: (
        <ColumnsSelect
          items={meta.table.columns}
          value={meta.table.columns.find((c) => c.name === state.displayColumn) ?? null}
          onChange={(col) =>
            setState((s) => {
              s.displayColumn = col?.name ?? "";
            })
          }
          placeholder={`auto (${meta.displayColumn})`}
          className="w-full"
        />
      ),
    },
    sidebar: {
      content: (
        <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          <Switch
            size="sm"
            checked={!state.hidden}
            onCheckedChange={(on) =>
              setState((s) => {
                s.hidden = !on;
              })
            }
          />
          {state.hidden ? "hidden" : "visible"}
        </label>
      ),
    },
    search: {
      hint: "⌘K, on by default",
      content: (
        <label className="flex items-center gap-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          <Switch
            size="sm"
            checked={state.searchable}
            onCheckedChange={(searchable) =>
              setState((s) => {
                s.searchable = searchable;
              })
            }
          />
          {state.searchable ? "included" : "excluded"}
        </label>
      ),
    },
    defaultSort: {
      hint: "Unset falls back to the last date/timestamp column, newest first",
      content: (
        <div className="flex items-center gap-2 flex-wrap">
          <ColumnsSelect
            items={meta.table.columns}
            value={meta.table.columns.find((c) => c.name === state.defaultSort) ?? null}
            onChange={(col) =>
              setState((s) => {
                s.defaultSort = col?.name ?? "";
              })
            }
            placeholder="auto"
            className="flex-1 min-w-40"
          />
          <Chip
            active={state.defaultSortDir === "asc"}
            onClick={() =>
              setState((s) => {
                s.defaultSortDir = "asc";
              })
            }
          >
            Asc
          </Chip>
          <Chip
            active={state.defaultSortDir === "desc"}
            onClick={() =>
              setState((s) => {
                s.defaultSortDir = "desc";
              })
            }
          >
            Desc
          </Chip>
          {state.defaultSort && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() =>
                setState((s) => {
                  s.defaultSort = "";
                })
              }
            >
              <X className="size-3.5" /> Clear
            </Button>
          )}
        </div>
      ),
    },
    tags: {
      content: (
        <TagsInput
          value={state.tags}
          onChange={(tags) =>
            setState((s) => {
              s.tags = tags;
            })
          }
          suggestions={knownTags}
          placeholder="e.g. pii, hot-path…"
        />
      ),
    },
  };

  if (!hasRealKey) {
    rows.configuredKey = {
      hint: "Saved in Lizard, not in the database. Checked for repeated or empty values on save.",
      content: (
        <KeyColumns
          meta={meta}
          value={state.pkCols}
          onChange={(pkCols) =>
            setState((s) => {
              s.pkCols = pkCols;
            })
          }
        />
      ),
    };
  }

  return (
    <>
      <SettingsList rows={rows} />

      {tableKey.error && (
        <p className="text-[12px] mt-2 text-right" style={{ color: "var(--destructive)" }}>
          {tableKey.error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2 mt-3">
        <Button
          disabled={tableKey.saving}
          onClick={async () => {
            if (await save()) onDone();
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
