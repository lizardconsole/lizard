"use client";

import Link from "next/link";
import { usePathname, useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  ChevronRight,
  Compass,
  Copy,
  Download,
  Info,
  MoreHorizontal,
  Pencil,
  Plus,
  Search,
  Settings as SettingsIcon,
  Settings2,
  Table2,
  X,
} from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { useAuth } from "@/components/auth-context";
import { savedQueryHref } from "@/app/explore/ai/ai-tab";
import { tableHref, customizeHref, infoHref } from "@/components/browse/use-schema-param";
import { dataApiUrl } from "@/components/browse/data-api";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { DataSelect } from "@/components/ui/data-select";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import {
  Sidebar as SidebarShell,
  SidebarHeader,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupLabel,
  SidebarMenu,
  SidebarMenuItem,
  SidebarMenuButton,
  SidebarMenuAction,
  SidebarMenuSub,
  SidebarMenuSubItem,
  SidebarMenuSubButton,
  SidebarSeparator,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useSchemaMeta } from "@/components/browse/useTableMeta";
import { useCatalog } from "@/components/browse/use-catalog";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { supportsSchemas } from "@/lib/types";
import { useDashboards } from "@/components/charts/use-dashboards";
import type { SavedQuery } from "@/lib/types";

const NAV = [
  { href: "/dashboards", label: "Dashboards", icon: "▦" },
  // Audit log lives in Settings (admin-only tab) — it's requireAdmin
  // server-side, so a global nav item was a dead link for non-admins.
  { href: "/settings", label: "Settings", icon: <SettingsIcon className="size-3.5" /> },
];

// Pinned dashboards/saved-queries shown under their nav item — capped so
// pins can't crowd out the schema/table browser below.
const MAX_PINNED = 5;

function loadedSchemasKey(conn: string) {
  return `lizard.schemas.${conn}`;
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  const theme = resolvedTheme === "light" ? "light" : "dark";
  return (
    <Button
      variant="secondary"
      size="sm"
      style={{ padding: "2px 8px" }}
      title={theme === "light" ? "Switch to dark theme" : "Switch to light theme"}
      onClick={() => setTheme(theme === "light" ? "dark" : "light")}
    >
      {theme === "light" ? "🌙" : "☀️"}
    </Button>
  );
}

// Both destinations keep their active tab in the URL (`?tab=`), so the menu can
// link straight at one section instead of always landing on the first tab.
const INFO_TABS = [
  ["columns", "Columns"],
  ["constraints", "Constraints"],
  ["relationships", "Relationships"],
  ["graph", "Graph"],
] as const;
const CUSTOMIZE_TABS = [
  ["settings", "Settings"],
  ["grid", "Grid"],
  ["columns", "Columns"],
  ["relationships", "Relationships"],
  ["views", "Views"],
] as const;

// Everything reachable for one table. Navigation + export only: the row-level
// mutations (import, new row) live on the table page because they're driven by
// dialog state there, not by a link.
function TableMenu({
  connection,
  schema,
  table,
  isView,
}: {
  connection: string;
  // already resolved for URLs by the caller — undefined when the engine has none
  schema: string | undefined;
  table: string;
  isView: boolean;
}) {
  const target = { connection, schema, table };
  // No filter/sort context out here, unlike the table page's own Export button
  // (which serializes the active view) — so this is deliberately the whole table.
  const exportHref = dataApiUrl({ connection, table, path: "export", schema });
  const qualified = schema ? `${schema}.${table}` : table;

  return (
    <DropdownMenuContent align="start" side="right" className="w-56">
      {/* Base UI requires GroupLabel to sit inside a Group — and the label
          names these navigation entries, so they share one. */}
      <DropdownMenuGroup>
        <DropdownMenuLabel className="truncate">
          {qualified}
          {isView && <span style={{ color: "var(--muted-foreground-faint)" }}> · view</span>}
        </DropdownMenuLabel>

        {/* Icons mirror the buttons these same destinations have elsewhere —
            Info/Customize on the table page, the gear on the saved-views tab. */}
        <DropdownMenuItem render={<Link href={tableHref(target)} />}>
          <Table2 className="size-3.5" /> Open
        </DropdownMenuItem>

        {/* Pure submenu triggers, deliberately not links: tapping is the only
            way to open a submenu on touch, and each submenu's first entry
            (Columns / Settings) is already the page's default tab anyway. */}
        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Info className="size-3.5" /> Info
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {INFO_TABS.map(([tab, label]) => (
              <DropdownMenuItem key={tab} render={<Link href={infoHref({ ...target, tab })} />}>
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>

        <DropdownMenuSub>
          <DropdownMenuSubTrigger>
            <Settings2 className="size-3.5" /> Customize
          </DropdownMenuSubTrigger>
          <DropdownMenuSubContent className="w-44">
            {CUSTOMIZE_TABS.map(([tab, label]) => (
              <DropdownMenuItem key={tab} render={<Link href={customizeHref({ ...target, tab })} />}>
                {label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuGroup>

      <DropdownMenuSeparator />
      <DropdownMenuItem render={<a href={exportHref} download />}>
        <Download className="size-3.5" /> Export all (CSV)
      </DropdownMenuItem>
      <DropdownMenuItem onClick={() => navigator.clipboard?.writeText(qualified)}>
        <Copy className="size-3.5" /> Copy qualified name
      </DropdownMenuItem>
    </DropdownMenuContent>
  );
}

function TableListSkeleton({ rows = 7 }: { rows?: number }) {
  const widths = [72, 54, 83, 61, 76, 48, 68, 58, 79, 52];
  return (
    <div className="px-2.5 py-1 space-y-2" aria-hidden>
      {Array.from({ length: rows }, (_, i) => (
        <Skeleton key={i} className="h-3.5 bg-foreground/10" style={{ width: `${widths[i % widths.length]}%` }} />
      ))}
    </div>
  );
}

function SchemaSection({
  connectionId,
  connectionName,
  schemaName,
  includeSchemaInUrl,
  tableQ,
  showHidden,
  onToggleHidden,
  showDivider,
  pathname,
}: {
  connectionId: string;
  connectionName: string;
  schemaName: string;
  includeSchemaInUrl: boolean;
  tableQ: string;
  showHidden: boolean;
  onToggleHidden: (v: boolean) => void;
  showDivider: boolean;
  pathname: string;
}) {
  const { schemaMeta: schemaData, isLoading, error } = useSchemaMeta(connectionName, schemaName);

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
    return { name: t.name, label: o?.label || t.name, hidden: o?.hidden ?? false, isView: t.kind === "view" };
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

  return (
    <div className="mb-1">
      {showDivider && <SidebarGroupLabel className="mt-2">{schemaName}</SidebarGroupLabel>}
      <SidebarMenu>
        {visibleTables.map((t) => {
          const path = `/browse/${connectionName}/${encodeURIComponent(t.name)}`;
          const urlSchema = includeSchemaInUrl ? schemaName : undefined;
          const href = tableHref({ connection: connectionName, schema: urlSchema, table: t.name });
          const active = pathname === path || pathname.startsWith(path + "/");
          return (
            <SidebarMenuItem key={t.name}>
              <SidebarMenuButton
                isActive={active}
                render={<Link href={href} title={t.label !== t.name ? t.name : undefined} />}
              >
                {t.label}
              </SidebarMenuButton>
              <DropdownMenu>
                <DropdownMenuTrigger render={<SidebarMenuAction showOnHover />}>
                  <MoreHorizontal />
                  <span className="sr-only">{t.label} actions</span>
                </DropdownMenuTrigger>
                <TableMenu connection={connectionName} schema={urlSchema} table={t.name} isView={t.isView} />
              </DropdownMenu>
            </SidebarMenuItem>
          );
        })}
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
      {showHidden &&
        hiddenTables.map((t) => {
          const path = `/browse/${connectionName}/${encodeURIComponent(t.name)}`;
          const href = tableHref({
            connection: connectionName,
            schema: includeSchemaInUrl ? schemaName : undefined,
            table: t.name,
          });
          const active = pathname === path || pathname.startsWith(path + "/");
          return (
            <Link
              key={t.name}
              href={href}
              title={`${t.label !== t.name ? t.name + " · " : ""}hidden — open to customize`}
              className="block rounded px-2.5 py-1 text-[14px] truncate line-through"
              style={{
                color: "var(--muted-foreground-faint)",
                background: active ? "var(--sidebar-accent)" : undefined,
              }}
            >
              {t.label}
            </Link>
          );
        })}
    </div>
  );
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useParams<{ connection?: string; schema?: string }>();
  const qc = useQueryClient();
  const { user } = useAuth();
  // ⌘K (the "Go to" palette) is owned by CommandPaletteProvider in the app
  // shell; here we only wire the router-navigation shortcuts. Explore
  // (row-content search + SQL) is ⌘E.
  // sidebar never unmounts across navigation (see the activeSchemaByConn
  // comment below), so this listener only needs registering once.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === "e") {
        e.preventDefault();
        router.push("/explore");
      } else if (e.key === ",") {
        e.preventDefault();
        router.push("/settings");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);
  const { data, isFetching: catalogLoading } = useCatalog();
  // Shares the ["dashboards"] cache with the list page — renames/deletes/pin
  // toggles invalidate it there, so the pinned list here stays fresh.
  const { data: dashboards } = useDashboards();
  const pinnedDashboards = useMemo(() => dashboards?.filter((d) => d.pinned) ?? [], [dashboards]);
  // Same ["saved-queries"] cache as /queries and Explore's History drawer —
  // pin/unpin toggles there invalidate it, so the pinned list here stays fresh.
  const { data: savedQueries } = useQuery<SavedQuery[]>({
    queryKey: ["saved-queries"],
    queryFn: async () => (await fetch("/api/saved-queries")).json(),
  });
  const pinnedQueries = useMemo(() => savedQueries?.filter((q) => q.pinned) ?? [], [savedQueries]);
  // In-memory is enough: the sidebar never unmounts across navigation.
  const [pinsOpen, setPinsOpen] = useState(true);
  const [queryPinsOpen, setQueryPinsOpen] = useState(true);

  const connections = useMemo(() => data?.connections ?? [], [data]);
  const [selected, setSelected] = useState<string>("");
  const [loaded, setLoaded] = useState<string[]>([]);
  const [addingSchema, setAddingSchema] = useState(false);
  const [schemaSearch, setSchemaSearch] = useState("");
  const [tableSearch, setTableSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  // Schema filter chip, remembered per connection in memory (the sidebar
  // never unmounts across navigation, so no localStorage needed) — switching
  // databases restores that database's own filter instead of leaking the
  // previous one or losing it.
  const [activeSchemaByConn, setActiveSchemaByConn] = useState<Record<string, string | null>>({});

  // follow the URL when browsing; otherwise keep/first connection
  useEffect(() => {
    if (params.connection) {
      if (params.connection !== selected) {
        setSelected(params.connection);
        setShowHidden(false);
      }
    } else if (connections.length > 0) {
      setSelected(connections[0].connectionName);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.connection, connections]);

  const conn = connections.find((c) => c.connectionName === selected);
  // Schema names load lazily per connection (cheap, but still a real query
  // for Postgres) instead of eagerly for every registered connection — see
  // /api/catalog/[connection]/schemas. schemasError stands in for the old
  // conn.error: a broken connection now surfaces here, at the point it's
  // actually selected, rather than being probed up front for every
  // connection whether the user looks at it or not.
  const { schemas: connSchemas, isLoading: schemasLoading, error: schemasError } = useConnectionSchemas(selected);
  const allSchemas = useMemo(() => connSchemas.map((s) => s.name), [connSchemas]);

  // restore loaded schemas per connection (default: first schema, or the one in the URL)
  useEffect(() => {
    if (!selected || allSchemas.length === 0) return;
    let stored: string[] = [];
    try {
      stored = JSON.parse(localStorage.getItem(loadedSchemasKey(selected)) ?? "[]");
    } catch {
      /* ignore */
    }
    let next = stored.filter((s) => allSchemas.includes(s));
    if (params.schema && allSchemas.includes(params.schema) && !next.includes(params.schema)) {
      next = [...next, params.schema];
    }
    if (next.length === 0) next = [allSchemas.includes("public") ? "public" : allSchemas[0]];
    setLoaded(next);
    setAddingSchema(false);
    setSchemaSearch("");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, allSchemas.join(","), params.schema]);

  // fall back to null if the remembered filter no longer matches a loaded
  // schema (e.g. it was just removed, or the schema list changed underneath).
  const activeSchemaRaw = activeSchemaByConn[selected] ?? null;
  const activeSchema = activeSchemaRaw && loaded.includes(activeSchemaRaw) ? activeSchemaRaw : null;
  const setActiveSchema = (next: string | null) => setActiveSchemaByConn((m) => ({ ...m, [selected]: next }));

  const persist = (next: string[], removedSchema?: string) => {
    setLoaded(next);
    if (removedSchema && activeSchema === removedSchema) setActiveSchema(null);
    try {
      localStorage.setItem(loadedSchemasKey(selected), JSON.stringify(next));
    } catch {
      /* ignore */
    }
  };

  const remaining = allSchemas.filter((s) => !loaded.includes(s));

  // Guard against the render where `selected` has moved to a new connection but
  // the effect restoring `loaded` hasn't run yet: only schemas the current
  // connection actually has are safe to fetch.
  const shownSchemas = loaded.filter((s) => allSchemas.includes(s)).filter((s) => !activeSchema || s === activeSchema);

  const tableQ = tableSearch.trim().toLowerCase();

  return (
    <SidebarShell collapsible="none" className="border-r">
      <SidebarHeader className="border-b">
        <div className="flex items-center gap-2 px-2 py-2">
          <Link href="/" className="flex items-center gap-2 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- static asset, no next/image benefit */}
            <img src="/icon-64.png" alt="" width={20} height={20} />
            <span className="font-semibold tracking-tight">Lizard</span>
          </Link>
          <span className="flex-1" />
          <ThemeToggle />
        </div>
      </SidebarHeader>

      <SidebarContent className="overflow-hidden">
        {/* nav */}
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={pathname.startsWith("/explore")} render={<Link href="/explore" />}>
                <span className="w-4 text-center">
                  <Compass className="size-3.5 inline" />
                </span>
                Explore
                <span className="ml-auto text-[10px]" style={{ color: "var(--muted-foreground-faint)" }}>
                  ⌘E
                </span>
              </SidebarMenuButton>
              {pinnedQueries.length > 0 && (
                <SidebarMenuAction
                  aria-label={queryPinsOpen ? "Collapse pinned queries" : "Expand pinned queries"}
                  onClick={() => setQueryPinsOpen((o) => !o)}
                >
                  <ChevronRight className={`transition-transform ${queryPinsOpen ? "rotate-90" : ""}`} />
                </SidebarMenuAction>
              )}
              {queryPinsOpen && pinnedQueries.length > 0 && (
                <SidebarMenuSub>
                  {pinnedQueries.slice(0, MAX_PINNED).map((q) => (
                    <SidebarMenuSubItem key={q.id}>
                      <SidebarMenuSubButton size="sm" render={<Link href={savedQueryHref(q)} />}>
                        <span>{q.name}</span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  ))}
                  {pinnedQueries.length > MAX_PINNED && (
                    <SidebarMenuSubItem>
                      <SidebarMenuSubButton size="sm" render={<Link href="/explore/saved" />}>
                        <span style={{ color: "var(--muted-foreground-faint)" }}>
                          +{pinnedQueries.length - MAX_PINNED} more
                        </span>
                      </SidebarMenuSubButton>
                    </SidebarMenuSubItem>
                  )}
                </SidebarMenuSub>
              )}
            </SidebarMenuItem>
            {NAV.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton isActive={active} render={<Link href={item.href} />}>
                    <span className="w-4 text-center">{item.icon}</span>
                    {item.label}
                    {item.href === "/settings" && (
                      <span className="ml-auto text-[10px]" style={{ color: "var(--muted-foreground-faint)" }}>
                        ⌘,
                      </span>
                    )}
                  </SidebarMenuButton>
                  {item.href === "/dashboards" && pinnedDashboards.length > 0 && (
                    <SidebarMenuAction
                      aria-label={pinsOpen ? "Collapse pinned dashboards" : "Expand pinned dashboards"}
                      onClick={() => setPinsOpen((o) => !o)}
                    >
                      <ChevronRight className={`transition-transform ${pinsOpen ? "rotate-90" : ""}`} />
                    </SidebarMenuAction>
                  )}
                  {item.href === "/dashboards" && pinsOpen && pinnedDashboards.length > 0 && (
                    <SidebarMenuSub>
                      {pinnedDashboards.slice(0, MAX_PINNED).map((d) => (
                        <SidebarMenuSubItem key={d.id}>
                          <SidebarMenuSubButton
                            size="sm"
                            isActive={pathname === `/dashboards/${d.id}`}
                            render={<Link href={`/dashboards/${d.id}`} />}
                          >
                            <span>{d.name}</span>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                      {pinnedDashboards.length > MAX_PINNED && (
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton size="sm" render={<Link href="/dashboards" />}>
                            <span style={{ color: "var(--muted-foreground-faint)" }}>
                              +{pinnedDashboards.length - MAX_PINNED} more
                            </span>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      )}
                    </SidebarMenuSub>
                  )}
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>

        <SidebarSeparator />

        {/* database selector */}
        <SidebarGroup>
          <SidebarGroupLabel>Database</SidebarGroupLabel>
          {connections.length === 0 ? (
            <p className="text-[12px] py-1 px-2" style={{ color: "var(--muted-foreground-faint)" }}>
              No connections yet
            </p>
          ) : (
            <DataSelect
              key={`${selected}-${connections.length}`}
              items={connections}
              loading={catalogLoading}
              value={connections.find((c) => c.connectionName === selected) ?? null}
              onChange={(c) => {
                if (c) {
                  setSelected(c.connectionName);
                  router.push(`/browse/${c.connectionName}`);
                }
              }}
              getValue={(c) => c.connectionName}
              getLabel={(c) => c.connectionName}
              className="w-full"
            />
          )}
          {/* A connection's health is no longer known up front (that meant
              probing every registered connection just to render this list) —
              it surfaces here, lazily, once this one is actually selected
              and its schema fetch fails. */}
          {schemasError && (
            <p className="text-[11.5px] mt-1 px-2" style={{ color: "var(--destructive)" }} title={schemasError.message}>
              connection error
            </p>
          )}
        </SidebarGroup>

        {/* schema selector */}
        {conn && !schemasError && conn.engine === "postgres" && (
          <SidebarGroup>
            <div className="flex items-center justify-between mb-1">
              <SidebarGroupLabel>Schemas</SidebarGroupLabel>
              {remaining.length > 0 && (
                <Button
                  variant="secondary"
                  size="sm"
                  style={{ padding: "0 7px" }}
                  title="Load another schema"
                  onClick={() => setAddingSchema((s) => !s)}
                >
                  <Plus className="size-3.5" />
                </Button>
              )}
            </div>
            <div className="flex flex-wrap gap-1 px-2">
              {loaded.map((s) => {
                const isActive = activeSchema === s;
                return (
                  <Chip
                    key={s}
                    active={isActive}
                    title={isActive ? `Showing only ${s} — click to show all` : `Filter to ${s}`}
                    onClick={() => setActiveSchema(isActive ? null : s)}
                    onRemove={
                      loaded.length > 1
                        ? () =>
                            persist(
                              loaded.filter((x) => x !== s),
                              s,
                            )
                        : undefined
                    }
                    removeLabel={`Remove ${s}`}
                  >
                    {s}
                  </Chip>
                );
              })}
            </div>
            {addingSchema && (
              <div className="mt-1.5 px-2">
                <InputGroup className="h-8 mb-1 shadow-none">
                  <InputGroupAddon align="inline-start">
                    <Search className="size-3.5" />
                  </InputGroupAddon>
                  <InputGroupInput
                    placeholder={`Search ${remaining.length} schemas…`}
                    value={schemaSearch}
                    autoFocus
                    onChange={(e) => setSchemaSearch(e.target.value)}
                  />
                  {schemaSearch && (
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-xs"
                        title="Clear"
                        aria-label="Clear"
                        onClick={() => setSchemaSearch("")}
                      >
                        <X />
                      </InputGroupButton>
                    </InputGroupAddon>
                  )}
                </InputGroup>
                <div className="space-y-0.5 max-h-56 overflow-y-auto scrollbar-thin">
                  {(() => {
                    const q = schemaSearch.trim().toLowerCase();
                    const matches = q ? remaining.filter((s) => s.toLowerCase().includes(q)) : remaining;
                    return (
                      <>
                        {matches.slice(0, 50).map((s) => (
                          <Button
                            variant="ghost"
                            // Not `block`: that overrides the button's own
                            // inline-flex layout, which drops the icon onto its
                            // own line above the label — two lines inside a
                            // fixed h-8 box, so every row clipped and ran into
                            // the next. Flex row + a truncating label instead
                            // (`truncate` on the flex container never applied to
                            // the text child either).
                            className="w-full justify-start rounded px-2 text-[13px] hoverable"
                            key={s}
                            style={{ color: "var(--muted-foreground)" }}
                            onClick={() => {
                              persist([...loaded, s]);
                              setAddingSchema(false);
                              setSchemaSearch("");
                            }}
                          >
                            <Plus className="size-3.5" />
                            <span className="truncate">{s}</span>
                          </Button>
                        ))}
                        {matches.length > 50 && (
                          <p className="px-2 py-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                            …{matches.length - 50} more — keep typing to narrow
                          </p>
                        )}
                        {matches.length === 0 && (
                          <p className="px-2 py-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
                            No schemas match
                          </p>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
          </SidebarGroup>
        )}

        {/* table filter */}
        {conn && !schemasError && loaded.length > 0 && (
          <div className="px-2 pb-1">
            <InputGroup className="h-8 shadow-none">
              <InputGroupAddon align="inline-start">
                <Search className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput
                placeholder="Filter tables…"
                value={tableSearch}
                onChange={(e) => setTableSearch(e.target.value)}
              />
              {tableSearch && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton
                    size="icon-xs"
                    title="Clear filter"
                    aria-label="Clear filter"
                    onClick={() => setTableSearch("")}
                  >
                    <X />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>
        )}

        {/* tables of loaded schemas — the one scrollable region; everything
            above (nav, database, schema selector, filter) stays fixed */}
        <SidebarGroup className="flex-1 min-h-0 pt-0 overflow-y-auto scrollbar-thin">
          {/* schemasLoading covers the schema-name fetch itself (see
              useConnectionSchemas) — a connection just selected hasn't
              resolved allSchemas yet, which used to be indistinguishable
              from "genuinely has none" back when schemas arrived eagerly
              with the rest of the catalog. Once that settles, an empty
              schema list — or `loaded` lagging behind a connection switch —
              is a real empty state, not a pending one, and that's what
              TableListSkeleton below is for. */}
          {conn && !schemasError && schemasLoading && <TableListSkeleton />}
          {conn && !schemasError && !schemasLoading && allSchemas.length === 0 && (
            <p className="px-2.5 py-2 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              No tables in this database.
            </p>
          )}
          {conn && !schemasError && allSchemas.length > 0 && shownSchemas.length === 0 && <TableListSkeleton />}
          {conn &&
            !schemasError &&
            shownSchemas.map((schemaName) => (
              <SchemaSection
                key={schemaName}
                connectionId={conn.connectionId}
                connectionName={conn.connectionName}
                schemaName={schemaName}
                includeSchemaInUrl={supportsSchemas(conn.engine)}
                tableQ={tableQ}
                showHidden={showHidden}
                onToggleHidden={setShowHidden}
                showDivider={shownSchemas.length > 1}
                pathname={pathname}
              />
            ))}
          {showHidden && conn && !schemasError && (
            <Button
              variant="ghost"
              className="flex items-center gap-1 mx-2.5 mt-1 mb-2 text-[12px] hoverable px-1 rounded"
              style={{ color: "var(--muted-foreground-faint)" }}
              onClick={() => setShowHidden(false)}
            >
              <span>⊘</span> hide hidden
            </Button>
          )}
          {conn && !schemasError && tableQ && (
            <p className="px-2.5 pt-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              filtering by "{tableSearch}"
            </p>
          )}
        </SidebarGroup>
      </SidebarContent>

      {/* user footer */}
      <SidebarFooter className="border-t">
        <div className="flex items-center gap-2 px-1 py-1">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-medium truncate" style={{ color: "var(--foreground)" }}>
              {user?.name || user?.email}
            </p>
            <p className="text-[11px] truncate" style={{ color: "var(--muted-foreground-faint)" }}>
              {user?.role}
            </p>
          </div>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            title="Profile"
            nativeButton={false}
            render={<Link href="/profile" />}
          >
            <Pencil className="size-3.5" />
          </Button>
          <Button
            variant="secondary"
            size="sm"
            className="shrink-0"
            title="Sign out"
            onClick={async () => {
              await fetch("/api/auth/logout", { method: "POST" });
              qc.clear();
              router.replace("/login");
            }}
          >
            ⏻
          </Button>
        </div>
      </SidebarFooter>
    </SidebarShell>
  );
}
