"use client";

import { usePermission } from "@/hooks/permission";
import Link from "next/link";
import { formatRowEstimate } from "@/lib/row-estimate";
import { humanize } from "@/lib/introspect/heuristics";
import { usePathname, useSearchParams } from "next/navigation";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/chip";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { tableHref, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";
import { useSaveScope, useScopeParams } from "./use-save-scope";
import type { TableMeta, SchemaDetail } from "@/components/browse/use-table-meta";
import { Edit, Eye } from "lucide-react";
import { SCHEMA_TABS } from "@/components/browse/schema-tabs";
import { useSchemaTab, withoutVfk } from "./use-schema-tab";

interface SchemaLayoutProps {
  children: React.ReactNode;
}

export default function SchemaLayout({ children }: SchemaLayoutProps) {
  const { connection, table, schema, meta, schemaMeta, isLoading, edit } = useSchemaTab();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const { loading: authLoading } = useAuth();
  const { canEdit } = usePermission();

  const parts = pathname.split("/").filter(Boolean);
  const seg = (edit ? parts.at(-2) : parts.at(-1)) as SchemaTab;
  const active = SCHEMA_TABS.find((t) => t.seg === seg) ?? SCHEMA_TABS[0]!;
  const backHref = tableHref({ connection, schema: meta?.schema ?? schema, table });

  useRequireAccess(!edit || canEdit, {
    loading: authLoading,
    fallback: schemaHref({
      connection,
      schema: meta?.schema ?? schema,
      table,
      tab: seg,
      search: scopeOnly(searchParams),
    }),
  });

  if (isLoading) return <Pad>Loading…</Pad>;
  if (!meta || !schemaMeta)
    return (
      <Pad>
        Table {schema ? `${schema}.` : ""}
        {table} not found on &ldquo;{connection}&rdquo;.{" "}
        <Link href={backHref} className="underline">
          Back
        </Link>
      </Pad>
    );

  const rowEstimate = formatRowEstimate(meta.table.rowEstimate);
  const { sizeBytes } = meta.table;
  const stats = [rowEstimate && `≈${rowEstimate} rows`, sizeBytes !== undefined && humanize.bytes(sizeBytes)].filter(Boolean).join(" · ");

  return (
    <div className={active.seg === "graph" ? undefined : "container"}>
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: connection, link: `/browse/${connection}` },
          { label: meta.label, link: backHref },
          { label: "Schema" },
        ]}
      />

      <div className="mb-5">
        <div>
          <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
            <h1 className="text-lg font-semibold wrap-break-word">{meta.label}</h1>
            {meta.isView && (
              <span className="tag" style={{ color: "var(--warning)" }}>
                view · read-only
              </span>
            )}
          </div>
          {meta.table.comment && (
            <p className="text-[13px] mt-1" style={{ color: "var(--muted-foreground)" }}>
              {meta.table.comment}
            </p>
          )}
          {stats && (
            <p className="text-[12px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
              {stats}
            </p>
          )}
        </div>
      </div>

      <div className="flex max-sm:flex-col items-center max-sm:items-stretch justify-between gap-2 sm:gap-4 mb-4">
        <Tabs value={active.seg} className="min-w-0">
          <div className="max-w-full overflow-x-auto overflow-y-hidden scrollbar-thin">
            <TabsList className="w-max min-w-max">
              {SCHEMA_TABS.map((t) => (
                <TabsTrigger
                  key={t.seg}
                  value={t.seg}
                  className="flex-none"
                  nativeButton={false}
                  render={
                    <Link
                      href={schemaHref({
                        connection,
                        schema: meta.schema,
                        table,
                        tab: t.seg,
                        search: scopeOnly(searchParams),
                      })}
                    />
                  }
                >
                  <t.icon className="size-3.5" /> {t.label}
                </TabsTrigger>
              ))}
            </TabsList>
          </div>
        </Tabs>
        {canEdit && active.editable && !(edit && active.draft) && (
          <Button
            variant={edit ? "default" : "secondary"}
            size="sm"
            className="shrink-0 max-sm:self-end"
            nativeButton={false}
            render={
              <Link
                href={schemaHref({
                  connection,
                  schema: meta.schema,
                  table,
                  tab: active.seg,
                  edit: !edit,
                  search: withoutVfk(searchParams),
                })}
                replace
              />
            }
          >
            {edit ? (
              <>
                <Eye className="size-3.5" /> Done
              </>
            ) : (
              <>
                <Edit className="size-3.5" /> Customize
              </>
            )}
          </Button>
        )}
      </div>

      {edit && active.editable && <ScopeBar meta={meta} schemaMeta={schemaMeta} connection={connection} />}

      {children}
    </div>
  );
}

function scopeOnly(searchParams: URLSearchParams): URLSearchParams {
  const q = new URLSearchParams();
  for (const key of ["scope", "pattern"]) {
    const value = searchParams.get(key);
    if (value) q.set(key, value);
  }
  return q;
}

interface ScopeBarProps {
  meta: TableMeta;
  schemaMeta: SchemaDetail;
  connection: string;
}

function ScopeBar({ meta, schemaMeta, connection }: ScopeBarProps) {
  const { hasSchema, scope, pattern, matchedSchemas, setScope } = useSaveScope(meta, schemaMeta, connection);

  const [{ pattern: draft }, setPatternParam] = useScopeParams({ debounce: 200 });

  if (!hasSchema || meta.schema === "public") return null;

  return (
    <div className="mb-5">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          Applies to:
        </span>
        <Chip active={scope === "schema"} onClick={() => setScope("schema")}>
          This schema ({meta.schema})
        </Chip>
        <Chip active={scope === "pattern"} onClick={() => setScope("pattern")}>
          Schema pattern
        </Chip>
        {scope === "pattern" && (
          <Input
            className="w-full sm:w-64"
            placeholder="e.g. org_*"
            value={draft || pattern}
            onChange={(e) => setPatternParam({ scope: "pattern", pattern: e.target.value })}
          />
        )}
      </div>
      {scope === "pattern" && (
        <p className="text-[11px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
          {pattern
            ? `matches ${matchedSchemas.length}: ${matchedSchemas.slice(0, 8).join(", ")}${matchedSchemas.length > 8 ? "…" : ""}`
            : "everything on this page is saved once and applied to every matching schema. Exact per-schema overrides still win."}
        </p>
      )}
    </div>
  );
}

interface PadProps {
  children: React.ReactNode;
}

function Pad({ children }: PadProps) {
  return (
    <div className="text-[14px]" style={{ color: "var(--muted-foreground)" }}>
      {children}
    </div>
  );
}
