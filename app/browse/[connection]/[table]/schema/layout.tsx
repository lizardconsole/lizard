"use client";

// Every section is a nested route (…/schema/columns), and so is edit mode
// (…/schema/columns/edit).
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Chip } from "@/components/ui/chip";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { tableHref, schemaHref, type SchemaTab } from "@/components/browse/use-schema-param";
import { useSaveScope } from "./use-save-scope";
import type { TableMeta, SchemaDetail } from "@/components/browse/useTableMeta";
import { Edit, Eye } from "lucide-react";
import { SCHEMA_TABS } from "@/components/browse/schema-tabs";
import { useSchemaTab } from "./use-schema-tab";

export default function SchemaLayout({ children }: { children: React.ReactNode }) {
  const { connection, table, schema, meta, schemaMeta, isLoading, edit } = useSchemaTab();
  const pathname = usePathname();

  const parts = pathname.split("/").filter(Boolean);
  const seg = (edit ? parts[parts.length - 2] : parts[parts.length - 1]) as SchemaTab;
  const active = SCHEMA_TABS.find((t) => t.seg === seg) ?? SCHEMA_TABS[0];
  const backHref = tableHref({ connection, schema: meta?.schema ?? schema, table });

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

  return (
    // The graph is a canvas — the extra room is the point of that tab.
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
          <div className="flex items-center gap-2.5">
            <h1 className="text-lg font-semibold">{meta.label}</h1>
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
          <p className="text-[12px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
            ≈{meta.table.rowEstimate.toLocaleString()} rows
          </p>
        </div>
      </div>

      <div className="flex items-center justify-between gap-4 mb-4">
        <Tabs value={active.seg}>
          <TabsList>
            {SCHEMA_TABS.map((t) => (
              <TabsTrigger
                key={t.seg}
                value={t.seg}
                // Each trigger *is* the link, so it renders an <a>, not the
                // <button> Base UI assumes by default.
                nativeButton={false}
                render={
                  // View page always: a draft can't follow you to the next tab.
                  <Link href={schemaHref({ connection, schema: meta.schema, table, tab: t.seg })} />
                }
              >
                <t.icon className="size-3.5" /> {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
        {active.editable && !(edit && active.draft) && (
          <Button
            variant={edit ? "default" : "secondary"}
            size="sm"
            nativeButton={false}
            render={
              <Link
                href={schemaHref({ connection, schema: meta.schema, table, tab: active.seg, edit: !edit })}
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

// Which schemas the customizations apply to: this one, or a glob (`org_*`).
function ScopeBar({ meta, schemaMeta, connection }: { meta: TableMeta; schemaMeta: SchemaDetail; connection: string }) {
  const { hasSchema, scope, pattern, matchedSchemas, setScope, setPattern } = useSaveScope(
    meta,
    schemaMeta,
    connection,
  );

  if (!hasSchema || meta.schema === "public") return null;

  return (
    <div className="mb-5">
      <div className="flex items-center gap-2">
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
            className="w-64"
            placeholder="e.g. org_*"
            value={pattern}
            onChange={(e) => setPattern(e.target.value)}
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

function Pad({ children }: { children: React.ReactNode }) {
  return (
    <div className="text-[14px]" style={{ color: "var(--muted-foreground)" }}>
      {children}
    </div>
  );
}
