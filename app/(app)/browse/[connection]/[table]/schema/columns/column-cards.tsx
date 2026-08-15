"use client";

// View mode of the Columns tab. Not a <table>: column widths can't fit both an
// 8-character name and a paragraph-long comment, so cards size themselves.
import { useMemo } from "react";
import type { ColumnMeta } from "@/components/browse/use-table-meta";
import { humanize } from "@/lib/introspect/heuristics";
import { ColumnHeader, ColumnFacts, ColumnFlags } from "./column-facts";
import { useFilterQuery, matchesFilter } from "../filter-input";
import { CardList, NoMatch } from "../card-list";

interface ColumnCardsProps {
  columns: ColumnMeta[];
  primaryKey: string[];
  uniqueConstraints?: string[][];
}

export function ColumnCards({ columns, primaryKey, uniqueConstraints = [] }: ColumnCardsProps) {
  const [filter, setFilter] = useFilterQuery();
  const visible = useMemo(
    () => columns.filter((cm) => matchesFilter(filter, cm.col.name, cm.label, cm.col.dataType, cm.col.comment)),
    [columns, filter],
  );

  return (
    <CardList
      count={columns.length}
      noun="columns"
      search={filter}
      onSearch={setFilter}
      empty={visible.length === 0 ? <NoMatch noun="columns" query={filter} /> : null}
    >
      {visible.map((cm) => (
        <div
          key={cm.col.name}
          className="rounded-lg border px-3 py-2.5 transition-colors hover:border-ring/60"
          style={{ borderColor: "var(--border)", background: "var(--card)" }}
        >
          <ColumnHeader
            col={cm.col}
            isPk={primaryKey.includes(cm.col.name)}
            // cm.label falls back to humanize(name) — pass it only when it's a
            // real rename, not the derived one.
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
    </CardList>
  );
}
