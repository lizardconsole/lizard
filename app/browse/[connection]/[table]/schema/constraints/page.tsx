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

      <Section label="Indexed columns">
        {meta.table.indexedColumns.length === 0 ? (
          <Empty>None known.</Empty>
        ) : (
          <div className="flex flex-wrap gap-2">
            {meta.table.indexedColumns.map((c) => (
              <span key={c} className="tag">
                {c}
              </span>
            ))}
          </div>
        )}
        <p className="text-[11px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
          Columns covered by some index — not a full index list (name/uniqueness/order aren&apos;t tracked yet).
        </p>
      </Section>
    </Card>
  );
}

interface SectionProps {
  label: string;
  children: React.ReactNode;
}

function Section({ label, children }: SectionProps) {
  return (
    <div>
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
