"use client";

import { useMemo } from "react";
import type { ColumnMeta } from "@/components/browse/use-table-meta";
import type { TableInfo } from "@/lib/types";
import { humanize } from "@/lib/introspect/heuristics";
import { ColumnHeader, ColumnFacts, ColumnFlags } from "./column-facts";
import { useFilterQuery, matchesFilter } from "../filter-input";
import { CardList, NoMatch } from "../card-list";

interface ColumnCardsProps {
  columns: ColumnMeta[];
  table: TableInfo;
  primaryKey: string[];
}

export function ColumnCards({ columns, table, primaryKey }: ColumnCardsProps) {
  const [filter, setFilter] = useFilterQuery();
  const detailFor = useMemo(() => new Map(table.columns.map((c) => [c.name, c])), [table]);
  const visible = useMemo(
    () => columns.filter((cm) => matchesFilter(filter, cm.col.name, cm.label, cm.col.dataType, detailFor.get(cm.col.name)?.comment)),
    [columns, filter, detailFor],
  );

  return (
    <CardList
      count={columns.length}
      noun="columns"
      search={filter}
      onSearch={setFilter}
      empty={visible.length === 0 ? <NoMatch noun="columns" query={filter} /> : null}
    >
      {visible.map((cm) => {
        const col = detailFor.get(cm.col.name);
        if (!col) return null;
        return (
          <div key={cm.col.name} className="rounded-lg border border-border bg-card px-3 py-2.5 transition-colors hover:border-ring/60">
            <ColumnHeader
              col={col}
              isPk={primaryKey.includes(cm.col.name)}
              label={cm.label === humanize(cm.col.name) ? undefined : cm.label}
            />
            <div className="mt-1.5">
              <ColumnFacts col={col} isUnique={table.uniqueConstraints.some((uc) => uc.includes(cm.col.name))} reference={cm.ref} />
            </div>
            <ColumnFlags
              col={col}
              widget={cm.widget}
              hidden={cm.hidden}
              hiddenInGrid={cm.hiddenInGrid}
              showOnCard={cm.showOnCard}
              readonly={cm.readonly}
              redacted={cm.redacted}
            />
          </div>
        );
      })}
    </CardList>
  );
}
