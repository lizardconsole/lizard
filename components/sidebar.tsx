"use client";

import Link from "next/link";
import { usePathname, useParams, useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useTheme } from "next-themes";
import {
  ChevronRight,
  CircleUser,
  Compass,
  Copy,
  Download,
  LayoutDashboard,
  LogOut,
  MoreHorizontal,
  Moon,
  Plus,
  Search,
  Settings as SettingsIcon,
  Sun,
  SunMoon,
  X,
} from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { useAuth } from "@/components/auth-context";
import { tableHref, schemaHref } from "@/components/browse/use-schema-param";
import { dataApiUrl } from "@/components/browse/data-api";
import { SCHEMA_TABS } from "@/components/browse/schema-tabs";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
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
  SidebarTrigger,
  SidebarRail,
} from "@/components/ui/sidebar";
import { Skeleton } from "@/components/ui/skeleton";
import { useSchemaMeta } from "@/components/browse/use-table-meta";
import {
  ConnectionPicker,
  useConnectionSearch,
  type ConnectionOption,
} from "@/components/connections/connection-picker";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { supportsSchemas } from "@/lib/types";
import { useDashboards } from "@/components/charts/use-dashboards";
import { MAX_PINNED_DASHBOARDS } from "@/config";

const NAV = [
  { href: "/dashboards", label: "Dashboards", icon: <LayoutDashboard className="size-3.5" /> },
  // Audit log lives in Settings (admin-only tab) — it's requireAdmin
  // server-side, so a global nav item was a dead link for non-admins.
  { href: "/settings/connections", label: "Settings", icon: <SettingsIcon className="size-3.5" /> },
];

function loadedSchemasKey(conn: string) {
  return `lizard.schemas.${conn}`;
}

const THEME_CYCLE = ["light", "dark", "system"] as const;
const THEME_ICON = { light: Sun, dark: Moon, system: SunMoon };

function ThemeToggle() {
  const { theme, setTheme } = useTheme();
  // next-themes reads the stored theme from localStorage, which the server
  // cannot see — so it renders `undefined` there and the real value on the
  // client's very first pass. Rendering that difference is a hydration
  // mismatch (server "system" vs client "light"), and React recovers from it
  // by regenerating the tree — which re-creates next-themes' own <script> and
  // produces the second error alongside it. Holding the server's answer for
  // one paint costs an icon swap and removes both.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const stored = mounted ? theme : undefined;
  const current = THEME_CYCLE.includes(stored as (typeof THEME_CYCLE)[number])
    ? (stored as (typeof THEME_CYCLE)[number])
    : "system";
  const next = THEME_CYCLE[(THEME_CYCLE.indexOf(current) + 1) % THEME_CYCLE.length];
  const Icon = THEME_ICON[current];
  return (
    <Tooltip>
      <TooltipTrigger
        render={
          <Button variant="ghost" size="sm" aria-label={`Theme: ${current}`} onClick={() => setTheme(next)}>
            <Icon className="size-3.5" />
          </Button>
        }
      />
      <TooltipContent>
        Theme: {current} (click for {next})
      </TooltipContent>
    </Tooltip>
  );
}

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

        {/* Schema sections listed flat (no "Schema ›" submenu, which cost a
            hover — a tap, on touch — to reach six short entries), and no
            "Open": clicking the table row this menu hangs off already does. */}
        {SCHEMA_TABS.map(({ seg, label, icon: Icon }) => (
          <DropdownMenuItem key={seg} render={<Link href={schemaHref({ ...target, tab: seg })} />}>
            <Icon className="size-3.5" /> {label}
          </DropdownMenuItem>
        ))}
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
        router.push("/explore/sql");
      } else if (e.key === ",") {
        e.preventDefault();
        router.push("/settings/connections");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router]);
  // Pins are resolved server-side and capped. This used to fetch every
  // dashboard and filter to the pinned few in the browser — the sidebar
  // renders on every page, so at fleet scale that was the whole library
  // downloaded on every navigation to show at most five links.
  // Shares the ["dashboards"] cache with the list page, so renames/deletes/pin
  // toggles there invalidate this too.
  const { data: pinnedDashboardsData } = useDashboards({ pinnedOnly: true, limit: MAX_PINNED_DASHBOARDS + 1 });
  const pinnedDashboards = pinnedDashboardsData ?? [];
  // In-memory is enough: the sidebar never unmounts across navigation.
  const [pinsOpen, setPinsOpen] = useState(true);

  const [selected, setSelected] = useState<string>("");
  const [loaded, setLoaded] = useState<string[]>([]);
  const [addingSchema, setAddingSchema] = useState(false);
  const [schemaSearch, setSchemaSearch] = useState("");
  const [tableSearch, setTableSearch] = useState("");
  const [showHidden, setShowHidden] = useState(false);

  const [activeSchemaByConn, setActiveSchemaByConn] = useState<Record<string, string | null>>({});

  const [conn, setConn] = useState<ConnectionOption | null>(null);
  const { data: candidates } = useConnectionSearch(
    params.connection ?? "",
    !conn || (!!params.connection && params.connection !== conn.name),
  );

  // follow the URL when browsing; otherwise keep/first connection
  useEffect(() => {
    if (params.connection && params.connection !== selected) {
      setSelected(params.connection);
      setShowHidden(false);
    }
    if (!candidates?.length) return;
    const wanted = params.connection ?? selected;
    const match = candidates.find((c) => c.name === wanted) ?? (wanted ? undefined : candidates[0]);
    if (match && match.name !== conn?.name) {
      setConn(match);
      if (!selected) setSelected(match.name);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.connection, candidates]);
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
    <SidebarShell collapsible="icon" className="border-r">
      <SidebarHeader className="border-b">
        <div className="flex items-center gap-2 px-2 py-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          {/* Home is always reachable, even collapsed. Expanding back out
              collapsed uses the toggle in the footer, or ⌘B. */}
          <Link href="/" className="flex items-center gap-2 min-w-0" title="Home" aria-label="Home">
            {/* eslint-disable-next-line @next/next/no-img-element -- static asset, no next/image benefit */}
            <img src="/icon-64.png" alt="" width={20} height={20} className="shrink-0" />
            <span className="font-semibold tracking-tight group-data-[collapsible=icon]:hidden">Lizard</span>
          </Link>
          <span className="flex-1 group-data-[collapsible=icon]:hidden" />
          <div className="group-data-[collapsible=icon]:hidden">
            <ThemeToggle />
          </div>
        </div>
      </SidebarHeader>

      <SidebarContent className="overflow-hidden">
        {/* nav */}
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={pathname.startsWith("/explore")} render={<Link href="/explore/sql" />}>
                <span className="w-4 text-center">
                  <Compass className="size-3.5 inline" />
                </span>
                <span className="group-data-[collapsible=icon]:hidden">Explore</span>
                <span
                  className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden"
                  style={{ color: "var(--muted-foreground-faint)" }}
                >
                  ⌘E
                </span>
              </SidebarMenuButton>
              {/* No pinned list here any more: saving from Explore now creates
                  a page, and pinned pages already hang off the Dashboards nav
                  item below. */}
            </SidebarMenuItem>
            {NAV.map((item) => {
              // Every settings tab still counts as "on Settings" for the nav
              // highlight, not just the connections one this item links to.
              const active =
                item.href === "/"
                  ? pathname === "/"
                  : item.href === "/settings/connections"
                    ? pathname.startsWith("/settings")
                    : pathname.startsWith(item.href);
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton isActive={active} render={<Link href={item.href} />}>
                    <span className="w-4 text-center">{item.icon}</span>
                    <span className="group-data-[collapsible=icon]:hidden">{item.label}</span>
                    {item.href === "/settings/connections" && (
                      <span
                        className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden"
                        style={{ color: "var(--muted-foreground-faint)" }}
                      >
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
                      {pinnedDashboards.slice(0, MAX_PINNED_DASHBOARDS).map((d) => (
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
                      {pinnedDashboards.length > MAX_PINNED_DASHBOARDS && (
                        <SidebarMenuSubItem>
                          <SidebarMenuSubButton size="sm" render={<Link href="/dashboards" />}>
                            <span style={{ color: "var(--muted-foreground-faint)" }}>
                              +{pinnedDashboards.length - MAX_PINNED_DASHBOARDS} more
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

        {/* database selector — hidden rather than squeezed when collapsed:
            a combobox/chip-list UI has no sensible icon-only rendering. */}
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>Database</SidebarGroupLabel>
          <ConnectionPicker
            value={conn}
            onChange={(c) => {
              if (!c) return;
              setConn(c);
              setSelected(c.name);
              if (pathname.startsWith("/browse")) router.push(`/browse/${c.name}`);
            }}
            placeholder="Search databases…"
            clearable={false}
            showDetail={false}
            className="w-full"
          />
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
          <SidebarGroup className="group-data-[collapsible=icon]:hidden">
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
          <div className="px-2 pb-1 group-data-[collapsible=icon]:hidden">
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
        <SidebarGroup className="flex-1 min-h-0 pt-0 overflow-y-auto scrollbar-thin group-data-[collapsible=icon]:hidden">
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
                connectionId={conn.id}
                connectionName={conn.name}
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
        <div className="flex items-center gap-2 px-1 py-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-stretch">
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p className="text-[13px] font-medium truncate" style={{ color: "var(--foreground)" }}>
              {user?.name || user?.email}
            </p>
            <p className="text-[11px] truncate" style={{ color: "var(--muted-foreground-faint)" }}>
              {user?.role}
            </p>
          </div>
          <Tooltip>
            <TooltipTrigger render={<SidebarTrigger variant="secondary" size="sm" className="shrink-0" />} />
            <TooltipContent>Toggle sidebar (⌘B / Ctrl+B)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  nativeButton={false}
                  render={<Link href="/profile" />}
                >
                  <CircleUser className="size-3.5" />
                </Button>
              }
            />
            <TooltipContent>Profile</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  variant="secondary"
                  size="sm"
                  className="shrink-0"
                  onClick={async () => {
                    await fetch("/api/auth/logout", { method: "POST" });
                    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
                    qc.setQueryData(["me"], { user: null });
                    router.replace("/login");
                  }}
                >
                  <LogOut className="size-3.5" />
                </Button>
              }
            />
            <TooltipContent>Sign out</TooltipContent>
          </Tooltip>
        </div>
      </SidebarFooter>
      <SidebarRail />
    </SidebarShell>
  );
}
