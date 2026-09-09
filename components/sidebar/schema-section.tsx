"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal } from "lucide-react";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { tableHref } from "@/components/browse/use-schema-param";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { tagColorFor } from "@/lib/data/tag-colors";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import {
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { TableMenu } from "./table-menu";
import type { TableOverride } from "@/lib/types";

export function TableListSkeleton({ rows = 7 }: { rows?: number }) {
  const widths = [72, 54, 83, 61, 76, 48, 68, 58, 79, 52];
  return (
    <div className="px-2.5 py-1 space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-3.5 bg-foreground/10" style={{ width: `${widths[i % widths.length]}%` }} />
      ))}
    </div>
  );
}

interface RowTable {
  name: string;
  label: string;
  isView: boolean;
  override: TableOverride | null;
}

interface TableRowProps {
  connectionId: string;
  connectionName: string;
  schemaName: string;
  urlSchema: string | undefined;
  pathname: string;
  t: RowTable;
  hidden: boolean;
  onSaved: () => void;
}

// TableMenu fetches (useTableMeta) as soon as it's mounted, so it's deferred
// until this row's dropdown has actually been opened at least once — a
// schema with many tables would otherwise fire one fetch per row on mount
// for a menu most rows never open. Kept mounted once opened (rather than
// tied to live open state) so Base UI's close animation still plays.
function TableRow({
  connectionId,
  connectionName,
  schemaName,
  urlSchema,
  pathname,
  t,
  hidden,
  onSaved,
}: TableRowProps) {
  const [hasOpened, setHasOpened] = useState(false);
  const path = `/browse/${connectionName}/${encodeURIComponent(t.name)}`;
  const href = tableHref({ connection: connectionName, schema: urlSchema, table: t.name });
  const active = pathname === path || pathname.startsWith(path + "/");
  const tagBorder = t.override?.tags?.length ? tagColorFor(t.override.tags).border : undefined;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className={`${hidden ? "line-through" : ""} ${tagBorder ? "border-l" : ""}`.trim() || undefined}
        style={{
          ...(hidden ? { color: "var(--muted-foreground-faint)" } : undefined),
          ...(tagBorder ? { borderLeftColor: tagBorder } : undefined),
        }}
        render={
          <Link
            href={href}
            title={
              hidden ? `${t.label !== t.name ? t.name + " · " : ""}hidden` : t.label !== t.name ? t.name : undefined
            }
          />
        }
      >
        {t.label}
      </SidebarMenuButton>
      <DropdownMenu onOpenChange={(open) => open && setHasOpened(true)}>
        <DropdownMenuTrigger render={<SidebarMenuAction showOnHover />}>
          <MoreHorizontal />
          <span className="sr-only">{t.label} actions</span>
        </DropdownMenuTrigger>
        {hasOpened && (
          <TableMenu
            connectionId={connectionId}
            connection={connectionName}
            schemaName={schemaName}
            schema={urlSchema}
            table={t.name}
            isView={t.isView}
            override={t.override}
            onSaved={onSaved}
          />
        )}
      </DropdownMenu>
    </SidebarMenuItem>
  );
}

interface SchemaSectionProps {
  connectionId: string;
  connectionName: string;
  schemaName: string;
  includeSchemaInUrl: boolean;
  tableQ: string;
  showHidden: boolean;
  onToggleHidden: (v: boolean) => void;
  showDivider: boolean;
  pathname: string;
}

export function SchemaSection({
  connectionId,
  connectionName,
  schemaName,
  includeSchemaInUrl,
  tableQ,
  showHidden,
  onToggleHidden,
  showDivider,
  pathname,
}: SchemaSectionProps) {
  const { schemaMeta: schemaData, isLoading, error } = useSchemaMeta(connectionName, schemaName);
  const qc = useQueryClient();
  const onTableOverrideSaved = () => qc.invalidateQueries({ queryKey: ["schema-meta", connectionName] });

  if (error) {
    return (
      <div className="px-2.5 py-1 text-[12px]" style={{ color: "var(--destructive)" }}>
        {schemaName} — failed to load
      </div>
    );
  }
  // Only a genuinely pending fetch shows the skeleton. Once it settles, an
  // empty schema is an empty state — not a loader that never resolves.
  if (isLoading) {
    return (
      <div className="mb-1">
        {showDivider && <SidebarGroupLabel className="mt-2">{schemaName}</SidebarGroupLabel>}
        <TableListSkeleton />
      </div>
    );
  }
  if (!schemaData) return null;

  const allTables = schemaData.tables.map((t) => {
    const o = resolveTableOverride(schemaData.tableOverrides, connectionId, schemaName, t.name);
    // `isView` is carried through so the table menu can label read-only
    // sources honestly (views have no import/insert path).
    return {
      name: t.name,
      label: o?.label || t.name,
      hidden: o?.hidden ?? false,
      isView: t.kind === "view",
      override: o,
    };
  });
  if (allTables.length === 0) {
    return (
      <div className="mb-1">
        {showDivider && <SidebarGroupLabel className="mt-2">{schemaName}</SidebarGroupLabel>}
        <p className="px-2.5 py-1 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          No tables.
        </p>
      </div>
    );
  }

  const visibleTables = allTables
    .filter((t) => !t.hidden)
    .filter((t) => !tableQ || t.label.toLowerCase().includes(tableQ) || t.name.toLowerCase().includes(tableQ));
  const hiddenTables = allTables
    .filter((t) => t.hidden)
    .filter((t) => !tableQ || t.label.toLowerCase().includes(tableQ) || t.name.toLowerCase().includes(tableQ));
  // everything filtered out by the search box — the toolbar already says so
  if (visibleTables.length === 0 && hiddenTables.length === 0) return null;

  const urlSchema = includeSchemaInUrl ? schemaName : undefined;

  return (
    <div className="mb-1">
      {showDivider && <SidebarGroupLabel className="mt-2">{schemaName}</SidebarGroupLabel>}
      <SidebarMenu className="gap-px">
        {visibleTables.map((t) => (
          <TableRow
            key={`${connectionId}:${t.name}`}
            connectionId={connectionId}
            connectionName={connectionName}
            schemaName={schemaName}
            urlSchema={urlSchema}
            pathname={pathname}
            t={t}
            hidden={false}
            onSaved={onTableOverrideSaved}
          />
        ))}
      </SidebarMenu>
      {hiddenTables.length > 0 && !showHidden && (
        <Button
          variant="ghost"
          className="flex items-center gap-1 px-2.5 py-1 text-[12px] w-full text-left rounded hoverable"
          style={{ color: "var(--muted-foreground-faint)" }}
          onClick={() => onToggleHidden(true)}
        >
          <span>⊘</span>
          <span>{hiddenTables.length} hidden</span>
        </Button>
      )}
      {showHidden && (
        <SidebarMenu className="gap-px">
          {hiddenTables.map((t) => (
            <TableRow
              key={`${connectionId}:${t.name}`}
              connectionId={connectionId}
              connectionName={connectionName}
              schemaName={schemaName}
              urlSchema={urlSchema}
              pathname={pathname}
              t={t}
              hidden
              onSaved={onTableOverrideSaved}
            />
          ))}
        </SidebarMenu>
      )}
    </div>
  );
}
