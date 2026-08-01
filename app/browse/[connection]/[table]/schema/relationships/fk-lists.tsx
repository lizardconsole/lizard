"use client";

// Read-only foreign-key lists (virtual / native / incoming) for one table,
// shared by both halves of the Relationships tab. A wide table can have 50+
// incoming FKs, so they're grouped by referencing table and laid out in a grid.
import { useMemo, useState } from "react";
import Link from "next/link";
import type { TableInfo, VirtualFk } from "@/lib/types";
import { SAME_SCHEMA, isPattern } from "@/lib/introspect/virtual-fk";
import { incomingForeignKeys } from "@/lib/introspect/foreign-keys";
import { schemaHref } from "@/components/browse/use-schema-param";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { ArrowRight, CornerDownRight, Filter, Link2, Plug, Sparkles, Table2, Upload, Download, X } from "lucide-react";

const FILTER_THRESHOLD = 8;

export function ForeignKeyLists({
  table,
  schemaTables,
  virtualFks,
  resolveConnectionName,
  // Connection *name* (URLs use names, not ids). Omit for unlinked names.
  connection,
  deletingId = null,
  onDeleteVirtualFk,
  saving = false,
}: {
  table: TableInfo;
  // Every table in this table's own schema — scanned for real FKs pointing
  // back at this table, so the "incoming" list has something to read.
  schemaTables: TableInfo[];
  virtualFks: VirtualFk[];
  resolveConnectionName: (id: string) => string;
  connection?: string;
  deletingId?: string | null;
  // Omit for a read-only rendering (e.g. the Info sheet) — hides the delete button.
  onDeleteVirtualFk?: (id: string) => void;
  // A new virtual FK is being submitted — shows a skeleton row and suppresses
  // the "No relationships yet" flash while the list is about to grow.
  saving?: boolean;
}) {
  const [filter, setFilter] = useState("");

  // Memoized on the same inputs as the grouping below: a fresh array each
  // render would stop that memo ever hitting, and this scans the whole schema.
  const incomingFks = useMemo(() => incomingForeignKeys(table, schemaTables), [table, schemaTables]);

  // One entry per referencing table: created_by/updated_by is one row, not two.
  const incomingGroups = useMemo(() => {
    const byTable = new Map<string, typeof incomingFks>();
    for (const entry of incomingFks) {
      const list = byTable.get(entry.fromTable);
      if (list) list.push(entry);
      else byTable.set(entry.fromTable, [entry]);
    }
    return [...byTable.entries()]
      .map(([fromTable, entries]) => ({ fromTable, entries }))
      .sort((a, b) => a.fromTable.localeCompare(b.fromTable));
  }, [incomingFks]);

  const q = filter.trim().toLowerCase();
  const visibleGroups = q
    ? incomingGroups.filter(
        (g) =>
          g.fromTable.toLowerCase().includes(q) ||
          g.entries.some((e) => e.fk.columns.some((c) => c.toLowerCase().includes(q))),
      )
    : incomingGroups;

  // Incoming keys nearly always land on the PK — named once in the subtitle
  // rather than repeated as "→ id" on every row.
  const pk = table.primaryKey.length === 1 ? table.primaryKey[0] : null;

  function tableLink(schema: string, name: string, conn?: string) {
    return (
      <TableRef
        connection={conn ?? connection}
        schema={schema}
        table={name}
        // Schema is only worth the pixels when it differs from the one we're on.
        showSchema={schema !== table.schema}
      />
    );
  }

  return (
    <div className="space-y-5">
      <section>
        <SectionHeader
          icon={Sparkles}
          label="Virtual relationships"
          count={virtualFks.length}
          hint="Defined here, not in the database"
        />
        {virtualFks.length === 0 && !saving ? (
          <Empty>No virtual relationships yet.</Empty>
        ) : (
          <div className="grid gap-1.5 lg:grid-cols-2">
            {virtualFks.map((v) => {
              const targetConn = resolveConnectionName(v.toConnection);
              const crossConnection = v.toConnection !== v.fromConnection;
              const first = v.pairs[0];
              const extraPairs = v.pairs.slice(1);
              return (
                <Row key={v.id} muted={deletingId === v.id}>
                  <div className="min-w-0 flex-1">
                    {v.label && <div className="text-[12.5px] font-medium mb-0.5">{v.label}</div>}
                    <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                      <Col>{first?.from ?? "—"}</Col>
                      <Arrow />
                      {crossConnection && (
                        <span className="tag gap-1">
                          <Plug className="size-2.5" />
                          {targetConn}
                        </span>
                      )}
                      <span className="min-w-0">
                        {tableLink(v.toSchema, v.toTable, crossConnection ? targetConn : undefined)}
                        <span className="code" style={{ color: "var(--muted-foreground-faint)" }}>
                          .{first?.to ?? "—"}
                        </span>
                      </span>
                    </div>
                    {(extraPairs.length > 0 || v.constants.length > 0 || v.joinHint) && (
                      <div className="flex flex-wrap gap-1 mt-1.5">
                        {extraPairs.map((p, i) => (
                          <span key={i} className="tag code">
                            and {p.from} = {p.to}
                          </span>
                        ))}
                        {v.constants.map((c, i) => (
                          <span key={i} className="tag code">
                            {c.side === "source" ? v.fromTable : v.toTable}.{c.toColumn} = &apos;{c.value}&apos;
                          </span>
                        ))}
                        {v.joinHint && <span className="tag code">hint: {v.joinHint}</span>}
                      </div>
                    )}
                  </div>
                  {onDeleteVirtualFk &&
                    (deletingId === v.id ? (
                      <span className="text-[12px] text-muted-foreground animate-pulse shrink-0 self-center">
                        Deleting…
                      </span>
                    ) : (
                      <AlertDialog>
                        <AlertDialogTrigger
                          render={
                            <Button
                              variant="secondary"
                              size="icon-sm"
                              className="shrink-0"
                              disabled={deletingId !== null}
                            >
                              <X />
                            </Button>
                          }
                        />
                        <AlertDialogContent>
                          <AlertDialogHeader>
                            <AlertDialogTitle>Delete Relationship</AlertDialogTitle>
                            <AlertDialogDescription>
                              Are you sure you want to delete this relationship? This action cannot be undone.
                            </AlertDialogDescription>
                          </AlertDialogHeader>
                          <AlertDialogFooter>
                            <AlertDialogCancel>Cancel</AlertDialogCancel>
                            <AlertDialogAction variant="destructive" onClick={() => onDeleteVirtualFk(v.id)}>
                              Delete
                            </AlertDialogAction>
                          </AlertDialogFooter>
                        </AlertDialogContent>
                      </AlertDialog>
                    ))}
                </Row>
              );
            })}
            {saving && (
              <Row muted>
                <div className="flex-1 space-y-1 animate-pulse">
                  <div className="h-3.5 bg-muted rounded w-1/3" />
                  <div className="h-3 bg-muted rounded w-2/3" />
                </div>
              </Row>
            )}
          </div>
        )}
      </section>

      {table.foreignKeys.length > 0 && (
        <section>
          <SectionHeader
            icon={Upload}
            label="References"
            count={table.foreignKeys.length}
            hint={`Columns on ${table.name} pointing at another table`}
          />
          <div className="grid gap-1.5 lg:grid-cols-2 xl:grid-cols-3">
            {table.foreignKeys.map((fk) => (
              <Row key={fk.constraintName} title={fk.constraintName}>
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <Link2 className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
                  <Col>{fk.columns.join(", ")}</Col>
                  <Arrow />
                  <span className="min-w-0">
                    {tableLink(fk.referencedSchema, fk.referencedTable)}
                    <span className="code" style={{ color: "var(--muted-foreground-faint)" }}>
                      .{fk.referencedColumns.join(", ")}
                    </span>
                  </span>
                </div>
              </Row>
            ))}
          </div>
        </section>
      )}

      {incomingGroups.length > 0 && (
        <section>
          <div className="flex items-end justify-between gap-3 mb-1.5">
            <SectionHeader
              className="mb-0"
              icon={Download}
              label="Referenced by"
              count={incomingFks.length}
              hint={`${incomingGroups.length} ${incomingGroups.length === 1 ? "table" : "tables"} point at ${table.name}${pk ? `.${pk}` : ""}`}
            />
            {incomingGroups.length > FILTER_THRESHOLD && (
              <div className="relative shrink-0">
                <Filter
                  className="size-3 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
                  style={{ color: "var(--muted-foreground-faint)" }}
                />
                <Input
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filter tables or columns…"
                  className="w-56 h-7 pl-7 text-[12.5px]"
                />
              </div>
            )}
          </div>
          {visibleGroups.length === 0 ? (
            <Empty>No table matches &ldquo;{filter.trim()}&rdquo;.</Empty>
          ) : (
            <div className="grid gap-1.5 lg:grid-cols-2 xl:grid-cols-3">
              {visibleGroups.map((g) => (
                <Row key={g.fromTable}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Table2 className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
                      {tableLink(table.schema, g.fromTable)}
                      {g.entries.length > 1 && (
                        <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                          ×{g.entries.length}
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-1 pl-4.5">
                      <CornerDownRight
                        className="size-3 shrink-0 -ml-4.5"
                        style={{ color: "var(--muted-foreground-faint)" }}
                      />
                      {g.entries.map(({ fk }) => (
                        <span key={fk.constraintName} className="tag code" title={fk.constraintName}>
                          {fk.columns.join(", ")}
                          {/* the common "→ id" case is already stated in the
                              section hint — only spell out the odd ones. */}
                          {!(pk && fk.referencedColumns.length === 1 && fk.referencedColumns[0] === pk) && (
                            <> → {fk.referencedColumns.join(", ")}</>
                          )}
                        </span>
                      ))}
                    </div>
                  </div>
                </Row>
              ))}
            </div>
          )}
        </section>
      )}
    </div>
  );
}

function SectionHeader({
  icon: Icon,
  label,
  count,
  hint,
  className = "mb-1.5",
}: {
  icon: React.ComponentType<{ className?: string; style?: React.CSSProperties }>;
  label: string;
  count: number;
  hint?: string;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="flex items-center gap-1.5">
        <Icon className="size-3" style={{ color: "var(--muted-foreground-faint)" }} />
        <span
          className="text-[11px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--muted-foreground-faint)" }}
        >
          {label}
        </span>
        {count > 0 && <span className="tag">{count}</span>}
      </div>
      {hint && (
        <div className="text-[11.5px] mt-0.5 code" style={{ color: "var(--muted-foreground-faint)" }}>
          {hint}
        </div>
      )}
    </div>
  );
}

function Row({ children, muted = false, title }: { children: React.ReactNode; muted?: boolean; title?: string }) {
  return (
    <div
      title={title}
      className={`rounded-md border px-2.5 py-2 flex items-start justify-between gap-2 transition-opacity ${
        muted ? "opacity-50 pointer-events-none" : ""
      }`}
      style={{ borderColor: "var(--border)", background: "var(--card)" }}
    >
      {children}
    </div>
  );
}

// A source column: the fixed half of every row, so it reads as data rather
// than prose.
function Col({ children }: { children: React.ReactNode }) {
  return (
    <span className="code wrap-break-word" style={{ fontSize: 11.5 }}>
      {children}
    </span>
  );
}

function Arrow() {
  return <ArrowRight className="size-3 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />;
}

// Related table name — a link into that table's own Relationships tab when the
// target is concrete. Glob/`$schema` virtual-FK targets resolve per row, so
// there's no single page to point at and they stay plain text.
function TableRef({
  connection,
  schema,
  table,
  showSchema,
}: {
  connection?: string;
  schema: string;
  table: string;
  showSchema: boolean;
}) {
  const label = (
    <>
      {showSchema && schema !== SAME_SCHEMA && (
        <span style={{ color: "var(--muted-foreground-faint)" }}>{schema}.</span>
      )}
      {table}
    </>
  );
  const concrete = schema !== SAME_SCHEMA && !isPattern(schema) && !isPattern(table);
  if (!connection || !concrete)
    return (
      <span className="code wrap-break-word" style={{ fontSize: 11.5 }}>
        {label}
      </span>
    );
  return (
    <Link
      href={schemaHref({ connection, schema, table, tab: "relationships" })}
      className="code wrap-break-word hover:underline"
      style={{ fontSize: 11.5, color: "var(--primary)" }}
    >
      {label}
    </Link>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
      {children}
    </p>
  );
}
