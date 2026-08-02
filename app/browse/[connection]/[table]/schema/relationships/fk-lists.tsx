"use client";

// Read-only foreign-key lists (virtual / native / incoming) for one table,
// shared by both halves of the Relationships tab. A wide table can have 50+
// incoming FKs, so they're grouped by referencing table and laid out in a grid.
import { useMemo } from "react";
import Link from "next/link";
import type { TableInfo, VirtualFk } from "@/lib/types";
import { SAME_SCHEMA, isPattern } from "@/lib/introspect/virtual-fk";
import { incomingForeignKeys } from "@/lib/introspect/foreign-keys";
import { schemaHref } from "@/components/browse/use-schema-param";
import { Button } from "@/components/ui/button";
import { useFilterQuery, matchesFilter, FILTER_THRESHOLD, FilterInput } from "../filter-input";
import { CardGrid, NoMatch, EmptyState } from "../card-list";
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
import {
  type LucideIcon,
  ArrowRight,
  CornerDownRight,
  Link2,
  Pencil,
  Plug,
  Plus,
  Sparkles,
  Table2,
  Upload,
  Download,
  X,
} from "lucide-react";

interface ForeignKeyListsProps {
  table: TableInfo;
  // Every table in this table's own schema — scanned for real FKs pointing
  // back at this table, so the "incoming" list has something to read.
  schemaTables: TableInfo[];
  virtualFks: VirtualFk[];
  resolveConnectionName: (id: string) => string;
  // Connection *name* (URLs use names, not ids). Omit for unlinked names.
  connection?: string;
  deletingId?: string | null;
  // Omit for a read-only rendering (e.g. the Info sheet) — hides the delete button.
  onDeleteVirtualFk?: (id: string) => void;
  // A new virtual FK is being submitted — shows a skeleton row and suppresses
  // the "No relationships yet" flash while the list is about to grow.
  saving?: boolean;
  // Where "Add relationship" goes when there are none. Omitted by the editor,
  // which already has the form on screen.
  addHref?: string;
  // Loads a relationship into the editor's form. Omitted in view mode.
  editHref?: (id: string) => string;
  // The one currently loaded there, marked so the form and the row agree.
  editingId?: string | null;
}

export function ForeignKeyLists({
  table,
  schemaTables,
  virtualFks,
  resolveConnectionName,
  connection,
  deletingId = null,
  onDeleteVirtualFk,
  saving = false,
  addHref,
  editHref,
  editingId = null,
}: ForeignKeyListsProps) {
  const [filter, setFilter] = useFilterQuery();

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

  const visibleGroups = incomingGroups.filter(
    (g) =>
      matchesFilter(filter, g.fromTable) || g.entries.some((e) => e.fk.columns.some((c) => matchesFilter(filter, c))),
  );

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

  const nothingAtAll =
    virtualFks.length === 0 && !saving && table.foreignKeys.length === 0 && incomingGroups.length === 0;

  return (
    <div className="space-y-5">
      {table.foreignKeys.length > 0 && (
        <section>
          <SectionHeader
            icon={Upload}
            label="References"
            count={table.foreignKeys.length}
            hint={`Columns on ${table.name} pointing at another table`}
          />
          <CardGrid>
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
          </CardGrid>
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
              hint={`From ${incomingGroups.length} ${incomingGroups.length === 1 ? "table" : "tables"}, pointing at ${table.name}${pk ? `.${pk}` : ""}`}
            />
            {incomingGroups.length > FILTER_THRESHOLD && (
              <FilterInput
                value={filter}
                onChange={setFilter}
                placeholder="Filter tables or columns…"
                className="w-56 shrink-0"
              />
            )}
          </div>
          {visibleGroups.length === 0 ? (
            <NoMatch noun="tables" query={filter} />
          ) : (
            <CardGrid>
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
            </CardGrid>
          )}
        </section>
      )}

      {(virtualFks.length > 0 || saving) && (
        <section>
          <SectionHeader
            icon={Sparkles}
            label="Virtual relationships"
            count={virtualFks.length}
            hint="Defined here, not in the database"
          />
          <CardGrid>
            {virtualFks.map((v) => {
              const targetConn = resolveConnectionName(v.toConnection);
              const crossConnection = v.toConnection !== v.fromConnection;
              const first = v.pairs[0];
              const extraPairs = v.pairs.slice(1);
              return (
                <Row key={v.id} muted={deletingId === v.id} active={editingId === v.id}>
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
                  {editHref && (
                    <Button
                      variant="secondary"
                      size="icon-sm"
                      className="shrink-0"
                      nativeButton={false}
                      title="Edit this relationship"
                      render={<Link href={editHref(v.id)} replace />}
                    >
                      <Pencil />
                    </Button>
                  )}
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
          </CardGrid>
        </section>
      )}

      {/* Only when the table is genuinely unlinked. A table with foreign keys
          and no virtual ones is the normal case — flagging that absence would
          read as something missing. */}
      {nothingAtAll && (
        <EmptyState
          icon={Link2}
          title="No relationships"
          description={`Nothing in ${table.schema} points at ${table.name}, and it points at nothing. You can define a virtual relationship if the database is missing a foreign key it should have.`}
          action={
            addHref && (
              <Button variant="secondary" size="sm" nativeButton={false} render={<Link href={addHref} />}>
                <Plus className="size-3.5" /> Add relationship
              </Button>
            )
          }
        />
      )}
    </div>
  );
}

interface SectionHeaderProps {
  icon: LucideIcon;
  label: string;
  count: number;
  hint?: string;
  className?: string;
}

function SectionHeader({ icon: Icon, label, count, hint, className = "mb-1.5" }: SectionHeaderProps) {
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
        <div className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
          {hint}
        </div>
      )}
    </div>
  );
}

interface RowProps {
  children: React.ReactNode;
  muted?: boolean;
  // Loaded in the editor's form — the row the changes above belong to.
  active?: boolean;
  title?: string;
}

function Row({ children, muted = false, active = false, title }: RowProps) {
  return (
    <div
      title={title}
      className={`rounded-md border px-2.5 py-2 flex items-start justify-between gap-2 transition-opacity ${
        muted ? "opacity-50 pointer-events-none" : ""
      }`}
      style={{
        borderColor: active ? "var(--ring)" : "var(--border)",
        background: "var(--card)",
        boxShadow: active ? "0 0 0 1px var(--ring)" : undefined,
      }}
    >
      {children}
    </div>
  );
}

// A source column: the fixed half of every row, so it reads as data rather
// than prose.
interface ColProps {
  children: React.ReactNode;
}

function Col({ children }: ColProps) {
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
interface TableRefProps {
  connection?: string;
  schema: string;
  table: string;
  showSchema: boolean;
}

function TableRef({ connection, schema, table, showSchema }: TableRefProps) {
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
