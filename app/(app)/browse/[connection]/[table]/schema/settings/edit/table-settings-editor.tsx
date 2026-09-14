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
  scope: "schema" | "pattern";
  saveSchema: string;
  onSaved: () => void;
  onDone: () => void;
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

export function TableSettingsEditor({
  meta,
  tableOverrides,
  scope,
  saveSchema,
  onSaved,
  onDone,
}: TableSettingsEditorProps) {
  const tableOv = resolveTableOverride(tableOverrides, meta.connectionId, saveSchema, meta.table.name);
  const hasRealKey = meta.hasRealKey;

  const [state, setState] = useState<TableSettingsState>(() => toState(tableOv));
  const knownTags = useTags();

  useEffect(() => {
    setState((s) => {
      Object.assign(s, toState(tableOv));
    });
  }, [scope]);

  async function save() {
    await saveOverride({
      kind: "table",
      connectionId: meta.connectionId,
      schema: saveSchema,
      table: meta.table.name,
      hidden: state.hidden,
      displayColumn: state.displayColumn || null,
      label: state.label || null,
      note: state.note || null,
      primaryKey: !hasRealKey && state.pkCols.length ? state.pkCols : null,
      searchable: state.searchable,
      defaultSort: state.defaultSort || null,
      defaultSortDir: state.defaultSort ? state.defaultSortDir : null,
      tags: state.tags,
    });
    onSaved();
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
      hint: "No declared key — pick columns to make row editing possible",
      content: (
        <ChipSelect
          multiple
          items={meta.table.columns.map((c) => c.name)}
          getKey={(name) => name}
          getTitle={(name, active) => (active ? `Remove ${name} from the key` : `Add ${name} to the key`)}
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

      <div className="flex items-center justify-end gap-2 mt-3">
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
