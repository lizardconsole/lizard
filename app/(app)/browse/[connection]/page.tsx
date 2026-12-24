"use client";

import { cn, range } from "@/lib/utils";
import type { ConnectionParams } from "@/lib/types/route";
import type { ChildrenProps } from "@/lib/types";
import { useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import Link from "next/link";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { useAuth } from "@/components/auth-context";
import { useConnection } from "@/components/connections/hooks";
import { useConnectionSchemas, useTableViews, tableHref } from "@/components/browse/hooks";
import { SchemaPicker } from "@/components/connections/schema-picker";
import type { CatalogTable } from "@/lib/types";
import type { ValueOption } from "@/lib/types/options";
import { humanize } from "@/lib/introspect/heuristics";
import { DataSelect } from "@/components/ui/data-select";
import { createQuerySchema } from "@/hooks/query-schema";
import { useDatabaseSize } from "./hooks";
import { z } from "zod";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { FileCode2, MoreHorizontal, Search, Settings2, X } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";

interface TableCardProps {
  connection: string;
  schema: string | null;
  table: CatalogTable;
  view: string | undefined;
}

function TableCard({ connection, schema, table, view }: TableCardProps) {
  const href = tableHref({ connection, schema, table: table.name, view });
  const stats = [
    table.rowEstimate > 0 ? `≈${table.rowEstimate.toLocaleString()} rows` : null,
    table.sizeBytes !== undefined ? humanize.bytes(table.sizeBytes) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="panel relative group flex text-[13px] font-medium overflow-hidden">
      <Link href={href} className="flex-1 px-4 py-3 min-w-0 pr-8">
        <div className="truncate">
          {table.name}
          {table.kind === "view" && <span className="ml-1.5 text-[10px] font-normal text-warning">view</span>}
        </div>
        {stats && <div className="text-[11px] font-normal mt-0.5 text-muted-foreground-faint">{stats}</div>}
      </Link>
      <div className="absolute top-1.5 right-1.5 opacity-0 group-hover:opacity-100 transition-opacity">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="ghost" size="icon-xs" />}>
            <MoreHorizontal />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end">
            <DropdownMenuItem render={<Link href={href} />}>Open table</DropdownMenuItem>
            <DropdownMenuItem render={<a href={href} target="_blank" rel="noreferrer" />}>Open in new tab</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </div>
  );
}

const TABLE_SORTS = ["name", "size", "rows"] as const;
type TableSort = (typeof TABLE_SORTS)[number];

const useBrowseParams = createQuerySchema({
  sort: z.enum(TABLE_SORTS).default("name"),
});

const SORT_OPTIONS: ValueOption<TableSort>[] = [
  { value: "name", label: "Name" },
  { value: "size", label: "Size" },
  { value: "rows", label: "Rows" },
];

function largestFirst(a: number | undefined, b: number | undefined): number {
  const known = (n: number | undefined) => n !== undefined && n >= 0;
  if (known(a) && known(b)) return b! - a!;
  return Number(known(b)) - Number(known(a));
}

function compareTables(sort: TableSort, a: CatalogTable, b: CatalogTable): number {
  if (sort === "size") return largestFirst(a.sizeBytes, b.sizeBytes) || a.name.localeCompare(b.name);
  if (sort === "rows") return largestFirst(a.rowEstimate, b.rowEstimate) || a.name.localeCompare(b.name);
  return a.name.localeCompare(b.name);
}

interface SchemaGridProps {
  connection: string;
  connectionId: string;
  schema: string | null;
  search: string;
  sort: TableSort;
}

function SchemaGrid({ connection, connectionId, schema, search, sort }: SchemaGridProps) {
  const { schemaMeta: schemaData, isLoading, error } = useSchemaMeta(connection, schema);
  const views = useTableViews(connectionId, schema);
  const q = search.trim().toLowerCase();

  if (error) {
    return <p className="text-[12.5px] text-destructive">Failed to load tables{schema ? ` for ${schema}` : ""}.</p>;
  }

  if (isLoading || !schemaData) {
    return (
      <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2" aria-hidden>
        {range(0, 8).map((i) => (
          <div key={i} className="panel px-4 py-3">
            <Skeleton className="h-3.5" style={{ width: `${[70, 55, 82, 61][i % 4]}%` }} />
            <Skeleton className="h-2.5 mt-2" style={{ width: "40%" }} />
          </div>
        ))}
      </div>
    );
  }

  const tables = schemaData.tables
    .filter((t) => !q || t.name.toLowerCase().includes(q))
    .slice()
    .sort((a, b) => compareTables(sort, a, b));

  if (tables.length === 0) {
    return <p className="text-[12.5px] text-muted-foreground-faint">No tables{q ? " match your search" : ""}.</p>;
  }

  return (
    <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
      {tables.map((t) => (
        <TableCard
          key={t.name}
          connection={connection}
          schema={schema}
          table={t}
          view={views[t.name]}
        />
      ))}
    </div>
  );
}

export default function ConnectionPage() {
  const { connection } = useParams<ConnectionParams>();
  const { connection: conn, isLoading, error } = useConnection(connection);
  const { isAdmin } = useAuth();
  const [search, setSearch] = useState("");
  const [{ sort }, setParams] = useBrowseParams();
  const [activeSchema, setActiveSchema] = useState<string | null>(null);
  const {
    schemas,
    hasSchemas,
    showSchemaPicker,
    isLoading: schemasLoading,
    error: schemasError,
  } = useConnectionSchemas(conn?.name);
  const databaseSize = useDatabaseSize(conn?.name);

  const sortedSchemas = useMemo(() => schemas.toSorted((a, b) => a.localeCompare(b)), [schemas]);

  useEffect(() => {
    if (activeSchema && sortedSchemas.includes(activeSchema)) return;
    if (sortedSchemas.length === 0) return;
    setActiveSchema(sortedSchemas.find((s) => s === "public") ?? sortedSchemas[0] ?? null);
  }, [sortedSchemas]);

  if (isLoading) return <PagePad>Loading…</PagePad>;
  if (error) return <PagePad className="text-destructive">Failed to load catalog.</PagePad>;
  if (!conn) return <PagePad>Connection &quot;{connection}&quot; not found.</PagePad>;

  return (
    <div className="container">
      <Breadcrumbs className="mb-5" items={[{ label: "Home", link: "/" }, { label: conn.label }]} />

      <div className="flex items-center gap-1.5 mb-1">
        <h1 className="text-xl font-semibold">{conn.label}</h1>
        {isAdmin && (
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label="Connection settings"
            title="Connection settings"
            nativeButton={false}
            render={<Link href={`/settings/connections/${conn.id}`} />}
          >
            <Settings2 className="size-3.5" />
          </Button>
        )}
        <Button
          size="icon-sm"
          variant="ghost"
          aria-label="DDL and ER diagram"
          title="DDL and ER diagram"
          nativeButton={false}
          render={<Link href={`/browse/${encodeURIComponent(conn.name)}/ddl`} />}
        >
          <FileCode2 className="size-3.5" />
        </Button>
      </div>
      <p className="text-[13px] mb-4 text-muted-foreground">
        {conn.database}
        {!schemasLoading && !schemasError && showSchemaPicker && ` · ${schemas.length} schemas`}
        {databaseSize !== null && ` · ${humanize.bytes(databaseSize)}`}
      </p>

      {schemasError && (
        <p className="text-[13px] mb-4 px-3 py-2 rounded-md border border-destructive/40 text-destructive">{schemasError.message}</p>
      )}

      <div className="flex flex-wrap items-center gap-2 mb-4">
        <InputGroup style={{ maxWidth: 320 }}>
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search tables…" value={search} onChange={(e) => setSearch(e.target.value)} autoFocus />
          {search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" title="Clear" aria-label="Clear" onClick={() => setSearch("")}>
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>

        {showSchemaPicker && (
          <SchemaPicker
            connectionName={conn.name}
            value={activeSchema}
            onChange={(name) => name && setActiveSchema(name)}
            className="w-48 bg-card"
          />
        )}

        <DataSelect
          items={SORT_OPTIONS}
          value={SORT_OPTIONS.find((o) => o.value === sort) ?? null}
          onChange={(o) => setParams({ sort: o?.value === "name" ? null : (o?.value ?? null) })}
          getTriggerLabel={(o) => `Sort: ${o.label}`}
          className="w-36 bg-card"
        />
      </div>

      {schemasLoading && (
        <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2" aria-hidden>
          {range(0, 8).map((i) => (
            <div key={i} className="panel px-4 py-3">
              <Skeleton className="h-3.5" style={{ width: `${[70, 55, 82, 61][i % 4]}%` }} />
              <Skeleton className="h-2.5 mt-2" style={{ width: "40%" }} />
            </div>
          ))}
        </div>
      )}

      {!schemasLoading && !schemasError && !hasSchemas && (
        <SchemaGrid connection={connection} connectionId={conn.id} schema={null} search={search} sort={sort} />
      )}
      {!schemasLoading && activeSchema && (
        <SchemaGrid key={activeSchema} connection={connection} connectionId={conn.id} schema={activeSchema} search={search} sort={sort} />
      )}
    </div>
  );
}

interface PagePadProps extends ChildrenProps {
  className?: string;
}

function PagePad({ children, className }: PagePadProps) {
  return <div className={cn("text-[14px] text-muted-foreground", className)}>{children}</div>;
}
