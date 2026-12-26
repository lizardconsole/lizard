"use client";

import Link from "next/link";
import type { CatalogTable, Relation, RelationEnd, VirtualFk } from "@/lib/types";
import { SAME_SCHEMA, isPattern } from "@/lib/introspect/virtual-fk";
import { qualifiedName } from "@/lib/utils";
import { schemaHref } from "@/components/browse/hooks";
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
  table: CatalogTable;
  schema: string | null;
  relations: Relation[];
  virtualFks: VirtualFk[];
  connectionId: string;
  resolveConnectionName(id: string): string;
  connection: string | undefined;
  deletingId?: string | null;
  onDeleteVirtualFk?(id: string): void;
  saving?: boolean;
  addHref?: string;
  editHref?(id: string): string;
  editingId?: string | null;
}

export function ForeignKeyLists({
  schema: ownSchema,
  table,
  relations,
  virtualFks,
  connectionId,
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

  const isThisTable = (end: RelationEnd) => end.connectionId === connectionId && end.schema === ownSchema && end.table === table.name;
  const outgoing = relations.filter((r) => isThisTable(r.from) && r.virtualId === null);
  const incoming = relations.filter((r) => isThisTable(r.to) && !isThisTable(r.from));

  const incomingGroups = Map.groupBy(incoming, (r) => qualifiedName(r.from.connectionId, r.from.schema, r.from.table))
    .values()
    .map((entries) => ({ from: entries[0]!.from, entries }))
    .toArray()
    .toSorted((a, b) => a.from.table.localeCompare(b.from.table));

  const visibleGroups = incomingGroups.filter(
    (g) => matchesFilter(filter, g.from.table) || g.entries.some((r) => r.from.columns.some((c) => matchesFilter(filter, c))),
  );

  const pk = table.primaryKey.length === 1 ? table.primaryKey[0] : null;

  function tableLink(schema: string | null, name: string, conn?: string) {
    return <TableRef connection={conn ?? connection} schema={schema} table={name} showSchema={schema !== ownSchema} />;
  }

  function endLink(end: RelationEnd) {
    const other = end.connectionId !== connectionId;
    return (
      <span className="min-w-0">
        {other && <span className="code text-[11.5px] text-muted-foreground-faint">{resolveConnectionName(end.connectionId)}.</span>}
        {tableLink(end.schema, end.table, other ? resolveConnectionName(end.connectionId) : undefined)}
      </span>
    );
  }

  const nothingAtAll = virtualFks.length === 0 && !saving && outgoing.length === 0 && incomingGroups.length === 0;

  return (
    <div className="space-y-5">
      {outgoing.length > 0 && (
        <section>
          <SectionHeader
            icon={Upload}
            label="References"
            count={outgoing.length}
            hint={`Columns on ${table.name} pointing at another table`}
          />
          <CardGrid>
            {outgoing.map((r) => (
              <Row key={r.id} title={r.name ?? ""}>
                <div className="flex items-center gap-1.5 flex-wrap min-w-0">
                  <Link2 className="size-3 shrink-0 text-muted-foreground-faint" />
                  <Col>{r.from.columns.join(", ")}</Col>
                  <Arrow />
                  <span className="min-w-0">
                    {endLink(r.to)}
                    <span className="code text-muted-foreground-faint">.{r.to.columns.join(", ")}</span>
                  </span>
                </div>
              </Row>
            ))}
          </CardGrid>
        </section>
      )}

      {incomingGroups.length > 0 && (
        <section>
          <div className="flex flex-wrap items-end justify-between gap-x-3 gap-y-2 mb-1.5">
            <SectionHeader
              className="mb-0 min-w-0"
              icon={Download}
              label="Referenced by"
              count={incoming.length}
              hint={`From ${incomingGroups.length} ${incomingGroups.length === 1 ? "table" : "tables"}, pointing at ${table.name}${pk ? `.${pk}` : ""}`}
            />
            {incomingGroups.length > FILTER_THRESHOLD && (
              <FilterInput
                value={filter}
                onChange={setFilter}
                placeholder="Filter tables or columns…"
                className="w-full sm:w-56 shrink-0"
              />
            )}
          </div>
          {visibleGroups.length === 0 ? (
            <NoMatch noun="tables" query={filter} />
          ) : (
            <CardGrid>
              {visibleGroups.map((g) => (
                <Row key={qualifiedName(g.from.connectionId, g.from.schema, g.from.table)}>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <Table2 className="size-3 shrink-0 text-muted-foreground-faint" />
                      {endLink(g.from)}
                      {g.entries.length > 1 && <span className="text-[11px] text-muted-foreground-faint">×{g.entries.length}</span>}
                    </div>
                    <div className="flex flex-wrap items-center gap-1 mt-1 pl-4.5">
                      <CornerDownRight className="size-3 shrink-0 -ml-4.5 text-muted-foreground-faint" />
                      {g.entries.map((r) => (
                        <span
                          key={r.id}
                          className="tag code inline-flex items-center gap-1"
                          title={r.virtualId ? (r.name ? `${r.name} (virtual)` : "Virtual relationship") : (r.name ?? undefined)}
                        >
                          {r.virtualId && <Sparkles className="size-2.5 shrink-0 text-muted-foreground-faint" />}
                          {r.from.columns.join(", ")}
                          {!(pk && r.to.columns.length === 1 && r.to.columns[0] === pk) && <> → {r.to.columns.join(", ")}</>}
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
          <SectionHeader icon={Sparkles} label="Virtual relationships" count={virtualFks.length} hint="Defined here, not in the database" />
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
                        <span className="code text-muted-foreground-faint">.{first?.to ?? "—"}</span>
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
                      <span className="text-[12px] text-muted-foreground animate-pulse shrink-0 self-center">Deleting…</span>
                    ) : (
                      <AlertDialog>
                        <AlertDialogTrigger
                          render={
                            <Button variant="secondary" size="icon-sm" className="shrink-0" disabled={deletingId !== null}>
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

      {nothingAtAll && (
        <EmptyState
          icon={Link2}
          title="No relationships"
          description={`Nothing in ${qualifiedName(ownSchema) || "this connection"} points at ${table.name}, and it points at nothing. You can define a virtual relationship if the database is missing a foreign key it should have.`}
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
        <Icon className="size-3 text-muted-foreground-faint" />
        <span className="text-[11px] font-semibold uppercase tracking-wider text-muted-foreground-faint">{label}</span>
        {count > 0 && <span className="tag">{count}</span>}
      </div>
      {hint && <div className="text-[11.5px] mt-0.5 text-muted-foreground">{hint}</div>}
    </div>
  );
}

interface RowProps {
  children: React.ReactNode;
  muted?: boolean;
  active?: boolean;
  title?: string;
}

function Row({ children, muted = false, active = false, title }: RowProps) {
  return (
    <div
      title={title}
      className={`rounded-md border bg-card px-2.5 py-2 flex items-start justify-between gap-2 transition-opacity ${
        active ? "border-ring ring-1 ring-ring" : "border-border"
      } ${muted ? "opacity-50 pointer-events-none" : ""}`}
    >
      {children}
    </div>
  );
}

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
  return <ArrowRight className="size-3 shrink-0 text-muted-foreground-faint" />;
}

interface TableRefProps {
  connection: string | undefined;
  schema: string | null;
  table: string;
  showSchema: boolean;
}

function TableRef({ connection, schema, table, showSchema }: TableRefProps) {
  const label = (
    <>
      {showSchema && schema && schema !== SAME_SCHEMA && <span className="text-muted-foreground-faint">{schema}.</span>}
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
      className="code wrap-break-word hover:underline text-[11.5px] text-primary"
    >
      {label}
    </Link>
  );
}
