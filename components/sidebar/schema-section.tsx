"use client";

import { useState } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { MoreHorizontal } from "lucide-react";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import { tableHref } from "@/components/browse/use-schema-param";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { tagRowStyle } from "@/lib/data/tag-colors";
import { cn, range } from "@/lib/utils";
import { DropdownMenu, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { SidebarGroupLabel, SidebarMenu, SidebarMenuItem, SidebarMenuButton, SidebarMenuAction } from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { Button } from "@/components/ui/button";
import { TableMenu } from "./table-menu";
import type { TableOverride } from "@/lib/types";

interface TableListSkeletonProps {
  rows?: number;
}

export function TableListSkeleton({ rows = 7 }: TableListSkeletonProps) {
  const widths = [72, 54, 83, 61, 76, 48, 68, 58, 79, 52];
  return (
    <div className="px-2.5 py-1 space-y-2" aria-hidden>
      {range(0, rows).map((i) => (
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
  onSaved(): void;
}

function TableRow({ connectionId, connectionName, schemaName, urlSchema, pathname, t, hidden, onSaved }: TableRowProps) {
  const [hasOpened, setHasOpened] = useState(false);
  const path = `/browse/${connectionName}/${encodeURIComponent(t.name)}`;
  const href = tableHref({ connection: connectionName, schema: urlSchema, table: t.name });
  const active = pathname === path || pathname.startsWith(path + "/");
  const tagStyle = t.override?.tags?.length ? tagRowStyle(t.override.tags) : undefined;

  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        className={cn(
          "rounded-l-none",
          hidden && "line-through",
          tagStyle &&
            "relative before:absolute before:inset-y-0 before:left-0 before:w-0.75 before:bg-(--tag-color) hover:bg-(--tag-fill)! data-active:bg-(--tag-fill)!",
        )}
        style={{
          ...(hidden ? { color: "var(--muted-foreground-faint)" } : undefined),
          ...tagStyle,
        }}
        render={
          <Link href={href} title={[t.label, t.label !== t.name ? t.name : null, hidden ? "hidden" : null].filter(Boolean).join(" · ")} />
        }
      >
        <span className="truncate">{t.label}</span>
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
  onToggleHidden(v: boolean): void;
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
