"use client";

import Link from "next/link";
import { usePathname, useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { CommandPaletteTrigger } from "@/components/command-palette";
import {
  ChevronRight,
  CircleUser,
  Compass,
  LayoutDashboard,
  LogOut,
  Plus,
  Search,
  Settings as SettingsIcon,
  Sparkles,
  X,
} from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import {
  Sidebar as SidebarShell,
  SidebarHeader,
  SidebarContent,
  useSidebar,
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
import {
  ConnectionPicker,
  useConnectionSearch,
  type ConnectionOption,
} from "@/components/connections/connection-picker";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { usePref } from "@/hooks/use-pref";
import { request } from "@/lib/request";
import { SIDEBAR_CONNECTION_PREF_KEY, SIDEBAR_PINS_OPEN_PREF_KEY } from "./pref-keys";
import { supportsSchemas } from "@/lib/types";
import { useDashboards } from "@/components/charts/use-dashboards";
import { feature } from "@/components/feature-flags";
import { MAX_PINNED_DASHBOARDS } from "@/config";
import { ThemeToggle } from "./theme-toggle";
import { SchemaSection, TableListSkeleton } from "./schema-section";

const NAV = [
  { href: "/dashboards", label: "Dashboards", icon: <LayoutDashboard className="size-3.5" /> },
  // Audit log lives in Settings (admin-only tab) — it's requireAdmin
  // server-side, so a global nav item was a dead link for non-admins.
  { href: "/settings/connections", label: "Settings", icon: <SettingsIcon className="size-3.5" /> },
];

function loadedSchemasKey(conn: string) {
  return `lizard.schemas.${conn}`;
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useParams<{ connection?: string; schema?: string }>();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { isMobile } = useSidebar();
  const aiEnabled = feature("ai");
  // ⌘K (the "Go to" palette) is owned by CommandPaletteProvider in the app
  // shell; here we only wire the router-navigation shortcuts. Explore
  // (row-content search + SQL) is ⌘E, Ask AI is ⌘I.
  // sidebar never unmounts across navigation (see the activeSchemaByConn
  // comment below), so this listener only needs registering once.
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey)) return;
      if (e.key.toLowerCase() === "e") {
        e.preventDefault();
        router.push("/explore/sql");
      } else if (e.key.toLowerCase() === "i" && aiEnabled) {
        e.preventDefault();
        router.push("/ai");
      } else if (e.key === ",") {
        e.preventDefault();
        router.push("/settings/connections");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, aiEnabled]);
  // Pins are resolved server-side and capped. This used to fetch every
  // dashboard and filter to the pinned few in the browser — the sidebar
  // renders on every page, so at fleet scale that was the whole library
  // downloaded on every navigation to show at most five links.
  // Shares the ["dashboards"] cache with the list page, so renames/deletes/pin
  // toggles there invalidate this too.
  const { data: pinnedDashboardsData } = useDashboards({ pinnedOnly: true, limit: MAX_PINNED_DASHBOARDS + 1 });
  const pinnedDashboards = pinnedDashboardsData ?? [];
  const [pinsOpen, setPinsOpen] = usePref<boolean>(SIDEBAR_PINS_OPEN_PREF_KEY, true);

  // The last connection the user actually navigated to or picked — not
  // whatever this got auto-defaulted to (see the effect below, which only
  // writes this on a real URL visit or a manual pick, never on its own
  // candidates[0] fallback) — so a fresh session opens back where they left
  // off instead of always landing on the first connection alphabetically.
  const [lastConnection, setLastConnection] = usePref<string>(SIDEBAR_CONNECTION_PREF_KEY, "");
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

  // follow the URL when browsing; otherwise keep/remembered/first connection
  useEffect(() => {
    if (params.connection && params.connection !== selected) {
      setSelected(params.connection);
      setShowHidden(false);
      if (params.connection !== lastConnection) setLastConnection(params.connection);
    }
    if (!candidates?.length) return;
    const wanted = params.connection || selected || lastConnection;
    const match = candidates.find((c) => c.name === wanted) ?? (wanted ? undefined : candidates[0]);
    if (match && match.name !== conn?.name) {
      setConn(match);
      if (!selected) setSelected(match.name);
    }
    // lastConnection is a real dependency (its async pref load must be able
    // to re-run this once it resolves, unlike selected/conn below, which
    // this effect itself sets and must not re-trigger on).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [params.connection, candidates, lastConnection]);
  // Schema names load lazily per connection (cheap, but still a real query
  // for Postgres) instead of eagerly for every registered connection — see
  // /api/catalog/[connection]/schemas. schemasError stands in for the old
  // conn.error: a broken connection now surfaces here, at the point it's
  // actually selected, rather than being probed up front for every
  // connection whether the user looks at it or not.
  const { schemas: allSchemas, isLoading: schemasLoading, error: schemasError } = useConnectionSchemas(selected);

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
        {isMobile && (
          <div className="px-2 pb-2">
            <CommandPaletteTrigger alwaysExpanded />
          </div>
        )}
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
            {aiEnabled && (
              <SidebarMenuItem>
                <SidebarMenuButton isActive={pathname.startsWith("/ai")} render={<Link href="/ai" />}>
                  <span className="w-4 text-center">
                    <Sparkles className="size-3.5 inline" />
                  </span>
                  <span className="group-data-[collapsible=icon]:hidden">Ask AI</span>
                  <span
                    className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden"
                    style={{ color: "var(--muted-foreground-faint)" }}
                  >
                    ⌘I
                  </span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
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
                      onClick={() => setPinsOpen(!pinsOpen)}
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
                            <span style={{ color: "var(--muted-foreground-faint)" }}>More pinned…</span>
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
              setLastConnection(c.name);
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
                    // Signing out locally must happen even if the server call
                    // fails — otherwise a network blip leaves someone sitting
                    // on an authenticated page believing they logged out.
                    await request.post("/api/auth/logout").catch(() => undefined);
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
