"use client";

// Edit mode of the Settings tab: the table-level override.
import { useEffect, useState } from "react";
import { X } from "lucide-react";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { saveOverride } from "../../save-override";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/chip";
import { ColumnsSelect } from "@/components/browse/columns-select";
import type { TableMeta } from "@/components/browse/useTableMeta";
import type { TableOverride } from "@/lib/types";

export function TableSettingsEditor({
  meta,
  tableOverrides,
  scope,
  saveSchema,
  onSaved,
  onDone,
}: {
  meta: TableMeta;
  tableOverrides: TableOverride[];
  // See ColumnOverridesEditor — resync trigger only, never the pattern text.
  scope: "schema" | "pattern";
  saveSchema: string;
  onSaved: () => void;
  // Leave edit mode — after a save, or on cancel, discarding the draft.
  onDone: () => void;
}) {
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

  useEffect(() => {
    setTableLabel(tableOv?.label ?? "");
    setDisplayCol(tableOv?.displayColumn ?? "");
    setHidden(tableOv?.hidden ?? false);
    setSearchable(tableOv?.searchable ?? true);
    setDefaultSort(tableOv?.defaultSort ?? "");
    setDefaultSortDir(tableOv?.defaultSortDir ?? "desc");
    setPkCols(tableOv?.primaryKey ?? []);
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
    });
    onSaved();
  }

  return (
    <>
      <Card className="p-4 gap-0">
        <div className="grid grid-cols-2 gap-3 mb-4">
          <div>
            <label className="label">Table label</label>
            <Input value={tableLabel} placeholder={meta.label} onChange={(e) => setTableLabel(e.target.value)} />
          </div>
          <div>
            <label className="label">Display column (used for FK labels)</label>
            <ColumnsSelect
              items={meta.table.columns}
              value={meta.table.columns.find((c) => c.name === displayCol) ?? null}
              onChange={(col) => setDisplayCol(col?.name ?? "")}
              placeholder={`auto (${meta.displayColumn})`}
              className="w-full"
            />
          </div>
        </div>
        <label className="flex items-center gap-2 text-[13px] mb-2" style={{ color: "var(--muted-foreground)" }}>
          <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
          Hide this table from the sidebar
        </label>
        <label className="flex items-center gap-2 text-[13px] mb-6" style={{ color: "var(--muted-foreground)" }}>
          <input type="checkbox" checked={searchable} onChange={(e) => setSearchable(e.target.checked)} />
          Include in global search (⌘K) — on by default; uncheck to exclude this table
        </label>

        <label className="label">Default sort</label>
        <p className="text-[12px] mb-2" style={{ color: "var(--muted-foreground)" }}>
          Applied whenever nobody&apos;s picked a sort yet this session. Left unset, tables fall back to their last
          date/timestamp column, newest first.
        </p>
        <div className="flex items-center gap-2 mb-6">
          <ColumnsSelect
            items={meta.table.columns}
            value={meta.table.columns.find((c) => c.name === defaultSort) ?? null}
            onChange={(col) => setDefaultSort(col?.name ?? "")}
            placeholder="auto (last date/timestamp column, desc)"
            className="flex-1"
          />
          <Chip active={defaultSortDir === "asc"} onClick={() => setDefaultSortDir("asc")}>
            Ascending
          </Chip>
          <Chip active={defaultSortDir === "desc"} onClick={() => setDefaultSortDir("desc")}>
            Descending
          </Chip>
          {defaultSort && (
            <Button variant="ghost" size="sm" onClick={() => setDefaultSort("")}>
              <X className="size-3.5" /> Clear
            </Button>
          )}
        </div>

        {!hasRealKey && (
          <div>
            <label className="label">
              Primary key — this table has no declared primary key or unique constraint. Pick one or more columns to
              make row editing/deleting possible.
            </label>
            <div className="flex flex-wrap gap-1.5 mt-1">
              {meta.table.columns.map((c) => {
                const on = pkCols.includes(c.name);
                return (
                  <Chip
                    key={c.name}
                    active={on}
                    title={on ? `Remove ${c.name} from the primary key` : `Add ${c.name} to the primary key`}
                    onClick={() => setPkCols((s) => (on ? s.filter((x) => x !== c.name) : [...s, c.name]))}
                  >
                    {c.name}
                  </Chip>
                );
              })}
            </div>
          </div>
        )}
      </Card>

      <div className="flex items-center gap-2 mt-2">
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
