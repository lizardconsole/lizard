"use client";

import { Card } from "@/components/ui/card";
import { useSchemaTab } from "../use-schema-tab";

export default function ConstraintsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null;

  return (
    <Card className="p-4 grid sm:grid-cols-2 gap-4">
      <Section label="Primary key">
        {meta.table.primaryKey.length === 0 ? (
          <Empty>None{meta.tableOverride?.primaryKey?.length ? " (using a configured key, see Settings)" : "."}</Empty>
        ) : (
          <span className="tag">{meta.table.primaryKey.join(", ")}</span>
        )}
      </Section>

      <Section label="Unique constraints">
        {meta.table.uniqueConstraints.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <div className="flex flex-wrap gap-2">
            {meta.table.uniqueConstraints.map((cols, i) => (
              <span key={i} className="tag">
                {cols.join(", ")}
              </span>
            ))}
          </div>
        )}
      </Section>

      <Section label="Check constraints">
        {meta.table.checkConstraints.length === 0 ? (
          <Empty>None.</Empty>
        ) : (
          <div className="space-y-1.5">
            {meta.table.checkConstraints.map((c) => (
              <div key={c.name} className="text-[11.5px] code wrap-break-word">
                {c.name}: {c.expression}
              </div>
            ))}
          </div>
        )}
      </Section>

      <Section label="Indexes" className="sm:col-span-2">
        {meta.table.indexes.length === 0 ? (
          <Empty>None known.</Empty>
        ) : (
          <ul className="divide-y rounded-lg border">
            {meta.table.indexes.map((idx) => (
              <li key={idx.name} className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2 text-[12.5px]">
                <span className="code">{idx.name}</span>
                <span className="min-w-0 flex-1" style={{ color: "var(--muted-foreground)" }}>
                  ({idx.columns.join(", ")})
                </span>
                {idx.primary && <span className="tag">primary</span>}
                {idx.unique && !idx.primary && <span className="tag">unique</span>}
                {/* Sorting or filtering on anything but columns[0] can't ride
                    this index, which is the difference between a fast browse
                    and a full-table sort. */}
                {idx.columns.length > 1 && (
                  <span className="tag" title={`Only "${idx.columns[0]}" is usable for sorting or ranging`}>
                    composite
                  </span>
                )}
                {idx.partial && (
                  <span className="tag" title="Covers only part of the table — an unfiltered scan can't use it">
                    partial
                  </span>
                )}
                {idx.method && idx.method !== "btree" && <span className="tag">{idx.method}</span>}
              </li>
            ))}
          </ul>
        )}
        <p className="text-[11px] mt-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
          Sortable and searchable columns:{" "}
          {meta.table.indexedColumns.length === 0 ? "none" : meta.table.indexedColumns.join(", ")} — the leading column
          of each non-partial index.
        </p>
      </Section>
    </Card>
  );
}

interface SectionProps {
  label: string;
  children: React.ReactNode;
  className?: string;
}

function Section({ label, children, className }: SectionProps) {
  return (
    <div className={className}>
      <div
        className="text-[11px] font-semibold uppercase tracking-wider mb-1.5"
        style={{ color: "var(--muted-foreground-faint)" }}
      >
        {label}
      </div>
      {children}
    </div>
  );
}

interface EmptyProps {
  children: React.ReactNode;
}

function Empty({ children }: EmptyProps) {
  return (
    <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
      {children}
    </p>
  );
}
