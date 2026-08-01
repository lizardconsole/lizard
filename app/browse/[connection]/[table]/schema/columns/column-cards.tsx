"use client";

// View mode of the Columns tab. Not a <table>: column widths can't fit both an
// 8-character name and a paragraph-long comment, so cards size themselves.
import { useMemo, useState } from "react";
import type { ColumnMeta } from "@/components/browse/useTableMeta";
import { humanize } from "@/lib/introspect/heuristics";
import { ColumnHeader, ColumnFacts, ColumnFlags } from "./column-facts";
import { Input } from "@/components/ui/input";
import { Filter } from "lucide-react";

const FILTER_THRESHOLD = 12;

export function ColumnCards({
  columns,
  primaryKey,
  uniqueConstraints = [],
}: {
  columns: ColumnMeta[];
  primaryKey: string[];
  uniqueConstraints?: string[][];
}) {
  const [filter, setFilter] = useState("");
  const q = filter.trim().toLowerCase();

  const visible = useMemo(
    () =>
      q
        ? columns.filter(
            (cm) =>
              cm.col.name.toLowerCase().includes(q) ||
              cm.label.toLowerCase().includes(q) ||
              cm.col.dataType.toLowerCase().includes(q) ||
              (cm.col.comment ?? "").toLowerCase().includes(q),
          )
        : columns,
    [columns, q],
  );

  return (
    <div>
      {columns.length > FILTER_THRESHOLD && (
        <div className="relative w-64 mb-2.5">
          <Filter
            className="size-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--muted-foreground-faint)" }}
          />
          <Input
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder={`Filter ${columns.length} columns…`}
            className="h-7 pl-7 text-[12.5px]"
          />
        </div>
      )}

      {visible.length === 0 ? (
        <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
          No column matches &ldquo;{filter.trim()}&rdquo;.
        </p>
      ) : (
        <div className="grid gap-2 md:grid-cols-2 2xl:grid-cols-3">
          {visible.map((cm) => (
            <div
              key={cm.col.name}
              className="rounded-lg border px-3 py-2.5 transition-colors hover:border-ring/60"
              style={{ borderColor: "var(--border)", background: "var(--card)" }}
            >
              <ColumnHeader
                col={cm.col}
                isPk={primaryKey.includes(cm.col.name)}
                // cm.label falls back to humanize(name) — pass it only when
                // it's a real rename, not the derived one.
                label={cm.label === humanize(cm.col.name) ? undefined : cm.label}
              />
              <div className="mt-1.5">
                <ColumnFacts
                  col={cm.col}
                  isUnique={uniqueConstraints.some((uc) => uc.includes(cm.col.name))}
                  reference={cm.ref}
                />
              </div>
              <ColumnFlags
                col={cm.col}
                widget={cm.widget}
                hidden={cm.hidden}
                hiddenInGrid={cm.hiddenInGrid}
                showOnCard={cm.showOnCard}
                readonly={cm.readonly}
                redacted={cm.redacted}
              />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
