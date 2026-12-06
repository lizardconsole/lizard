"use client";

import { Fragment } from "react";
import { ChevronRight } from "lucide-react";
import { Card } from "@/components/ui/card";
import type { IndexInfo, TableInfo } from "@/lib/types";
import { humanize } from "@/lib/introspect/heuristics";
import { useSchemaTab } from "../use-schema-tab";

type KeyRole = "Primary key" | "Unique" | "Indexes";

interface KeyRow {
  role: KeyRole;
  columns: string[];
  index: IndexInfo | null;
}

interface KeyGroup {
  role: KeyRole;
  rows: KeyRow[];
}

const ROLES: KeyRole[] = ["Primary key", "Unique", "Indexes"];

function sameColumns(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((c, i) => c === b[i]);
}

function enforcesUniqueness(row: KeyRow): boolean {
  return row.role === "Unique" && !row.index?.partial && !row.index?.invalid;
}

function keyGroups(table: TableInfo): KeyGroup[] {
  const rows: KeyRow[] = table.indexes.map((index) => ({
    role: index.primary ? "Primary key" : index.unique ? "Unique" : "Indexes",
    columns: index.columns,
    index,
  }));
  if (table.primaryKey.length > 0 && !rows.some((r) => r.role === "Primary key")) {
    rows.push({ role: "Primary key", columns: table.primaryKey, index: null });
  }
  for (const columns of table.uniqueConstraints) {
    if (rows.some((r) => enforcesUniqueness(r) && sameColumns(r.columns, columns))) continue;
    rows.push({ role: "Unique", columns, index: null });
  }
  return ROLES.map((role) => ({ role, rows: rows.filter((r) => r.role === role) })).filter((g) => g.rows.length > 0);
}

export default function ConstraintsTab() {
  const { meta } = useSchemaTab();
  if (!meta) return null;

  const { table } = meta;
  const groups = keyGroups(table);
  const hasPrimaryKey = groups.some((g) => g.role === "Primary key");
  const rowCount = groups.reduce((sum, g) => sum + g.rows.length, 0);

  return (
    <div className="space-y-3">
      <Card className="p-0 gap-0 overflow-hidden">
        <div className="flex items-baseline justify-between gap-3 px-4 pt-3.5 pb-2.5">
          <SectionLabel>Keys &amp; indexes</SectionLabel>
          <span className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            {rowCount} total
          </span>
        </div>

        {!hasPrimaryKey && (
          <p className="px-4 pb-2.5 text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            No primary key{meta.tableOverride?.primaryKey?.length ? " — using a configured key, see Settings." : "."}
          </p>
        )}

        {groups.length === 0 ? (
          <p className="px-4 pb-3.5 text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            No indexes known.
          </p>
        ) : (
          groups.map((group) => (
            <section key={group.role} className="border-t">
              <div
                className="flex items-center gap-1.5 px-4 py-1.5 text-[10.5px] font-semibold uppercase tracking-wider bg-muted/40"
                style={{ color: "var(--muted-foreground-faint)" }}
              >
                {group.role}
                {group.rows.length > 1 && <span className="font-normal normal-case tracking-normal">· {group.rows.length}</span>}
              </div>
              <ul className="divide-y">
                {group.rows.map((row, i) => (
                  <KeyRowItem key={row.index?.name ?? `${row.role}-${i}`} row={row} />
                ))}
              </ul>
            </section>
          ))
        )}

        <div
          className="flex flex-wrap items-center gap-1.5 border-t px-4 py-2.5 text-[11.5px]"
          style={{ color: "var(--muted-foreground)" }}
        >
          <span title="Columns that lead a full index, so sorting or filtering on them doesn't scan the whole table">
            Fast to sort &amp; filter by
          </span>
          {table.indexedColumns.length === 0 ? (
            <span style={{ color: "var(--muted-foreground-faint)" }}>— none</span>
          ) : (
            table.indexedColumns.map((c) => (
              <span key={c} className="tag">
                {c}
              </span>
            ))
          )}
        </div>
      </Card>

      {table.checkConstraints.length === 0 ? (
        <p className="text-[12px] px-1" style={{ color: "var(--muted-foreground-faint)" }}>
          Check constraints · none
        </p>
      ) : (
        <Card className="p-4 gap-2">
          <SectionLabel>Check constraints</SectionLabel>
          <div className="space-y-1.5">
            {table.checkConstraints.map((c) => (
              <div key={c.name} className="text-[11.5px] code wrap-break-word">
                {c.name}: {c.expression}
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

interface KeyRowItemProps {
  row: KeyRow;
}

function KeyRowItem({ row }: KeyRowItemProps) {
  const { index, columns } = row;
  const composite = columns.length > 1;
  return (
    <li className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 text-[12.5px]">
      <div
        className="flex min-w-0 flex-wrap items-center gap-1"
        title={composite ? `Only "${columns[0]}" is usable on its own for sorting or ranging` : undefined}
      >
        {columns.map((c, i) => (
          <Fragment key={`${i}-${c}`}>
            {i > 0 && <ChevronRight className="size-3" style={{ color: "var(--muted-foreground-faint)" }} />}
            <span className="tag">{c}</span>
          </Fragment>
        ))}
      </div>
      <div className="flex items-center gap-1.5">
        {index?.partial && <Modifier title="Covers only part of the table — an unfiltered scan can't use it">partial</Modifier>}
        {index?.method && index.method !== "btree" && <Modifier>{index.method}</Modifier>}
        {index?.ttlSeconds !== undefined && <TtlTag seconds={index.ttlSeconds} field={columns[0]} />}
        {index?.invalid && (
          <Modifier title="The index build failed or is in progress — the database doesn't use it" warning>
            invalid
          </Modifier>
        )}
      </div>
      {index && (
        <span
          className="code ml-auto max-w-full truncate text-[11px] sm:max-w-[45%]"
          title={index.name}
          style={{ color: "var(--muted-foreground-faint)" }}
        >
          {index.name}
        </span>
      )}
    </li>
  );
}

interface ModifierProps {
  children: React.ReactNode;
  title?: string | undefined;
  warning?: boolean | undefined;
}

function Modifier({ children, title, warning }: ModifierProps) {
  return (
    <span
      className="rounded px-1.5 py-px text-[10.5px] border"
      title={title}
      style={{ color: warning ? "var(--warning)" : "var(--muted-foreground)" }}
    >
      {children}
    </span>
  );
}

interface TtlTagProps {
  seconds: number;
  field: string | undefined;
}

function TtlTag({ seconds, field }: TtlTagProps) {
  const title =
    seconds === 0
      ? `Documents are deleted at the time stored in "${field}"`
      : `Documents are deleted ${humanize.duration(seconds)} after the time in "${field}"`;
  return (
    <Modifier title={title} warning>
      TTL {seconds === 0 ? "at date" : humanize.duration(seconds)}
    </Modifier>
  );
}

interface SectionLabelProps {
  children: React.ReactNode;
}

function SectionLabel({ children }: SectionLabelProps) {
  return (
    <div className="text-[11px] font-semibold uppercase tracking-wider" style={{ color: "var(--muted-foreground-faint)" }}>
      {children}
    </div>
  );
}
