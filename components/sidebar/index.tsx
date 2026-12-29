"use client";

import Link from "next/link";
import { usePathname, useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { CommandPaletteTrigger } from "@/components/command-palette";
import {
  Bookmark,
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
import { ConnectionPicker, useConnectionSearch, type ConnectionOption } from "@/components/connections/connection-picker";
import { useConnectionSchemas } from "@/components/browse/hooks";
import { usePref } from "@/hooks/pref";
import { request } from "@/lib/request";
import {
  SIDEBAR_CONNECTION_PREF_KEY,
  SIDEBAR_PINS_OPEN_PREF_KEY,
  SIDEBAR_SETTINGS_PINS_OPEN_PREF_KEY,
  SIDEBAR_VIEW_PINS_OPEN_PREF_KEY,
} from "./pref-keys";
import { useExploreViews, useSettingsPins } from "@/components/hooks";
import { useDashboards, useDashboardsHref } from "@/components/charts/hooks";
import { config } from "@/config/client";
import { ThemeToggle } from "./theme-toggle";
import { SchemaSection, TableListSkeleton } from "./schema-section";

const NAV = [
  { href: "/dashboards", label: "Dashboards", icon: <LayoutDashboard className="size-3.5" /> },
  { href: "/views", label: "Views", icon: <Bookmark className="size-3.5" /> },
  { href: "/settings", label: "Settings", icon: <SettingsIcon className="size-3.5" /> },
];

interface PinnedLink {
  id: string;
  name: string;
  href: string;
}

interface PinnedGroup {
  noun: string;
  items: PinnedLink[];
  max: number;
  open: boolean;
  setOpen(open: boolean): void;
}

interface PinnedSubmenuProps {
  group: PinnedGroup;
  moreHref: string;
  pathname: string;
}

function isPathWithin(pathname: string, href: string): boolean {
  return pathname === href || pathname.startsWith(`${href}/`);
}

function PinnedSubmenu({ group, moreHref, pathname }: PinnedSubmenuProps) {
  const { max } = group;
  if (group.items.length === 0) return null;
  return (
    <>
      <SidebarMenuAction
        aria-label={group.open ? `Collapse pinned ${group.noun}` : `Expand pinned ${group.noun}`}
        onClick={() => group.setOpen(!group.open)}
      >
        <ChevronRight className={`transition-transform ${group.open ? "rotate-90" : ""}`} />
      </SidebarMenuAction>
      {group.open && (
        <SidebarMenuSub>
          {group.items.slice(0, max).map((item) => (
            <SidebarMenuSubItem key={item.id}>
              <SidebarMenuSubButton size="sm" isActive={isPathWithin(pathname, item.href)} render={<Link href={item.href} />}>
                <span>{item.name}</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
          {group.items.length > max && (
            <SidebarMenuSubItem>
              <SidebarMenuSubButton size="sm" render={<Link href={moreHref} />}>
                <span className="text-muted-foreground-faint">More pinned…</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          )}
        </SidebarMenuSub>
      )}
    </>
  );
}

type SidebarParams = { connection?: string; schema?: string };

function loadedSchemasKey(conn: string) {
  return `lizard.schemas.${conn}`;
}

interface TableFilterState {
  connected: boolean;
  schemasError: Error | null;
  schemasLoading: boolean;
  hasSchemas: boolean;
  loadedSchemas: string[];
}

function showsTableFilter({ connected, schemasError, schemasLoading, hasSchemas, loadedSchemas }: TableFilterState): boolean {
  if (!connected || schemasError) return false;
  if (loadedSchemas.length > 0) return true;
  return !schemasLoading && !hasSchemas;
}

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useParams<SidebarParams>();
  const [signingOut, setSigningOut] = useState(false);
  const { user } = useAuth();
  const { isMobile, setOpenMobile } = useSidebar();
  const aiEnabled = config.features.ai;
  const DASHBOARD_MAX_PINNED = config.DASHBOARD_MAX_PINNED;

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
        router.push("/settings");
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [router, aiEnabled]);

  const { data: pinnedDashboardsPage } = useDashboards({ pinnedOnly: true, limit: DASHBOARD_MAX_PINNED + 1 });
  const dashboardsHref = useDashboardsHref();
  const pinnedDashboards = pinnedDashboardsPage?.rows ?? [];
  const [pinsOpen, setPinsOpen] = usePref<boolean>(SIDEBAR_PINS_OPEN_PREF_KEY, true);
  const [viewPinsOpen, setViewPinsOpen] = usePref<boolean>(SIDEBAR_VIEW_PINS_OPEN_PREF_KEY, true);
  const { data: exploreViews } = useExploreViews();
  const [settingsPinsOpen, setSettingsPinsOpen] = usePref<boolean>(SIDEBAR_SETTINGS_PINS_OPEN_PREF_KEY, true);
  const { pins: settingsPins } = useSettingsPins();
  const pinnedGroups: Record<string, PinnedGroup> = {
    "/dashboards": {
      noun: "dashboards",
      items: pinnedDashboards.map((d) => ({ id: d.id, name: d.name, href: `/dashboards/${d.id}` })),
      max: DASHBOARD_MAX_PINNED,
      open: pinsOpen,
      setOpen: setPinsOpen,
    },
    "/views": {
      noun: "views",
      items: (exploreViews ?? []).filter((v) => v.pinned).map((v) => ({ id: v.id, name: v.name, href: `/views/${v.id}` })),
      max: DASHBOARD_MAX_PINNED,
      open: viewPinsOpen,
      setOpen: setViewPinsOpen,
    },
    "/settings": {
      noun: "settings",
      items: settingsPins.map((p) => ({ id: p.href, name: p.label, href: p.href })),
      max: settingsPins.length,
      open: settingsPinsOpen,
      setOpen: setSettingsPinsOpen,
    },
  };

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
  }, [params.connection, candidates, lastConnection]);

  const {
    schemas: allSchemas,
    hasSchemas,
    showSchemaPicker,
    isLoading: schemasLoading,
    error: schemasError,
  } = useConnectionSchemas(selected);

  useEffect(() => {
    if (!selected || allSchemas.length === 0) return;
    let stored: string[] = [];
    try {
      stored = JSON.parse(localStorage.getItem(loadedSchemasKey(selected)) ?? "[]");
    } catch {}
    let next = stored.filter((s) => allSchemas.includes(s));
    if (params.schema && allSchemas.includes(params.schema) && !next.includes(params.schema)) {
      next = [...next, params.schema];
    }
    if (next.length === 0) {
      const fallback = allSchemas.includes("public") ? "public" : allSchemas[0];
      next = fallback === undefined ? [] : [fallback];
    }
    setLoaded(next);
    setAddingSchema(false);
    setSchemaSearch("");
  }, [selected, JSON.stringify(allSchemas), params.schema]);

  const activeSchemaRaw = activeSchemaByConn[selected] ?? null;
  const activeSchema = activeSchemaRaw && loaded.includes(activeSchemaRaw) ? activeSchemaRaw : null;
  const setActiveSchema = (next: string | null) => setActiveSchemaByConn((m) => ({ ...m, [selected]: next }));

  const persist = (next: string[], removedSchema?: string) => {
    setLoaded(next);
    if (removedSchema && activeSchema === removedSchema) setActiveSchema(null);
    try {
      localStorage.setItem(loadedSchemasKey(selected), JSON.stringify(next));
    } catch {}
  };

  const remaining = allSchemas.filter((s) => !loaded.includes(s));

  const shownSchemas = loaded.filter((s) => allSchemas.includes(s)).filter((s) => !activeSchema || s === activeSchema);

  const tableQ = tableSearch.trim().toLowerCase();

  return (
    <SidebarShell
      collapsible="icon"
      className="border-r"
      onClickCapture={(event) => {
        if (!isMobile) return;
        const target = event.target as HTMLElement | null;
        if (!target) return;
        if (target.closest("button") || target.closest("a[href]")) {
          setOpenMobile(false);
        }
      }}
    >
      <SidebarHeader className="border-b">
        <div className="flex items-center gap-2 px-2 py-2 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0">
          <Link href="/" className="flex items-center gap-2 min-w-0" title="Home" aria-label="Home">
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
        <SidebarGroup>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={pathname.startsWith("/explore")} render={<Link href="/explore/sql" />}>
                <span className="w-4 text-center">
                  <Compass className="size-3.5 inline" />
                </span>
                <span className="group-data-[collapsible=icon]:hidden">Explore</span>
                <span className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden text-muted-foreground-faint">⌘E</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {aiEnabled && (
              <SidebarMenuItem>
                <SidebarMenuButton isActive={pathname.startsWith("/ai")} render={<Link href="/ai" />}>
                  <span className="w-4 text-center">
                    <Sparkles className="size-3.5 inline" />
                  </span>
                  <span className="group-data-[collapsible=icon]:hidden">Ask AI</span>
                  <span className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden text-muted-foreground-faint">⌘I</span>
                </SidebarMenuButton>
              </SidebarMenuItem>
            )}
            {NAV.map((item) => {
              const active = pathname.startsWith(item.href);
              const linkHref = item.href === "/dashboards" ? dashboardsHref : item.href;
              return (
                <SidebarMenuItem key={item.href}>
                  <SidebarMenuButton isActive={active} render={<Link href={linkHref} />}>
                    <span className="w-4 text-center">{item.icon}</span>
                    <span className="group-data-[collapsible=icon]:hidden">{item.label}</span>
                    {item.href === "/settings" && (
                      <span className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden text-muted-foreground-faint">⌘,</span>
                    )}
                  </SidebarMenuButton>
                  {pinnedGroups[item.href] && (
                    <PinnedSubmenu group={pinnedGroups[item.href]!} moreHref={linkHref} pathname={pathname} />
                  )}
                </SidebarMenuItem>
              );
            })}
          </SidebarMenu>
        </SidebarGroup>

        <SidebarSeparator />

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
          {schemasError && (
            <p className="text-[11.5px] mt-1 px-2 text-destructive" title={schemasError.message}>
              connection error
            </p>
          )}
        </SidebarGroup>

        {conn && !schemasError && showSchemaPicker && (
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
                    {...(loaded.length > 1 && {
                      onRemove: () =>
                        persist(
                          loaded.filter((x) => x !== s),
                          s,
                        ),
                    })}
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
                      <InputGroupButton size="icon-xs" title="Clear" aria-label="Clear" onClick={() => setSchemaSearch("")}>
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
                            className="w-full justify-start rounded px-2 text-[13px] hoverable text-muted-foreground"
                            key={s}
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
                          <p className="px-2 py-1 text-[11.5px] text-muted-foreground-faint">
                            …{matches.length - 50} more — keep typing to narrow
                          </p>
                        )}
                        {matches.length === 0 && <p className="px-2 py-1 text-[11.5px] text-muted-foreground-faint">No schemas match</p>}
                      </>
                    );
                  })()}
                </div>
              </div>
            )}
          </SidebarGroup>
        )}

        {showsTableFilter({ connected: !!conn, schemasError, schemasLoading, hasSchemas, loadedSchemas: loaded }) && (
          <div className="px-2 pb-1 group-data-[collapsible=icon]:hidden">
            <InputGroup className="h-8 shadow-none">
              <InputGroupAddon align="inline-start">
                <Search className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput placeholder="Filter tables…" value={tableSearch} onChange={(e) => setTableSearch(e.target.value)} />
              {tableSearch && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton size="icon-xs" title="Clear filter" aria-label="Clear filter" onClick={() => setTableSearch("")}>
                    <X />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>
        )}

        <SidebarGroup className="flex-1 min-h-0 pt-0 overflow-y-auto scrollbar-thin group-data-[collapsible=icon]:hidden">
          {conn && !schemasError && schemasLoading && <TableListSkeleton />}
          {conn && !schemasError && hasSchemas && shownSchemas.length === 0 && <TableListSkeleton />}
          {conn && !schemasError && !schemasLoading && !hasSchemas && (
            <SchemaSection
              connectionId={conn.id}
              connectionName={conn.name}
              schema={null}
              tableQ={tableQ}
              showHidden={showHidden}
              onToggleHidden={setShowHidden}
              showDivider={false}
              pathname={pathname}
            />
          )}
          {conn &&
            !schemasError &&
            shownSchemas.map((schema) => (
              <SchemaSection
                key={schema}
                connectionId={conn.id}
                connectionName={conn.name}
                schema={schema}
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
              className="flex items-center gap-1 mx-2.5 mt-1 mb-2 text-[12px] hoverable px-1 rounded text-muted-foreground-faint"
              onClick={() => setShowHidden(false)}
            >
              <span>⊘</span> hide hidden
            </Button>
          )}
          {conn && !schemasError && tableQ && (
            <p className="px-2.5 pt-1 text-[11.5px] text-muted-foreground-faint">filtering by "{tableSearch}"</p>
          )}
        </SidebarGroup>
      </SidebarContent>

      <SidebarFooter className="border-t">
        <div className="flex items-center gap-2 px-1 py-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-stretch">
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p className="text-[13px] font-medium truncate text-foreground">{user?.name || user?.email}</p>
            {user?.name && <p className="text-[11px] truncate text-muted-foreground-faint">{user.email}</p>}
          </div>
          <Tooltip>
            <TooltipTrigger render={<SidebarTrigger variant="secondary" size="sm" className="shrink-0" />} />
            <TooltipContent>Toggle sidebar (⌘B / Ctrl+B)</TooltipContent>
          </Tooltip>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button variant="secondary" size="sm" className="shrink-0" nativeButton={false} render={<Link href="/profile" />}>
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
                  disabled={signingOut}
                  onClick={async () => {
                    setSigningOut(true);
                    await request.post("/api/auth/logout").catch(() => undefined);
                    window.location.replace("/login?signedOut=1");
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
