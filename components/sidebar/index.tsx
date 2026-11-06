"use client";

import Link from "next/link";
import { usePathname, useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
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
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { usePref } from "@/hooks/pref";
import { request } from "@/lib/request";
import { SIDEBAR_CONNECTION_PREF_KEY, SIDEBAR_PINS_OPEN_PREF_KEY, SIDEBAR_VIEW_PINS_OPEN_PREF_KEY } from "./pref-keys";
import { useExploreViews } from "@/components/use-explore-views";
import { supportsSchemas } from "@/lib/types";
import { useDashboards } from "@/components/charts/use-dashboards";
import { config } from "@/config/client";
import { ThemeToggle } from "./theme-toggle";
import { SchemaSection, TableListSkeleton } from "./schema-section";

const NAV = [
  { href: "/dashboards", label: "Dashboards", icon: <LayoutDashboard className="size-3.5" /> },
  { href: "/views", label: "Views", icon: <Bookmark className="size-3.5" /> },
  { href: "/settings/connections", label: "Settings", icon: <SettingsIcon className="size-3.5" /> },
];

interface PinnedLink {
  id: string;
  name: string;
  href: string;
}

interface PinnedGroup {
  noun: string;
  items: PinnedLink[];
  open: boolean;
  setOpen(open: boolean): void;
}

interface PinnedSubmenuProps {
  group: PinnedGroup;
  max: number;
  moreHref: string;
  pathname: string;
}

function PinnedSubmenu({ group, max, moreHref, pathname }: PinnedSubmenuProps) {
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
              <SidebarMenuSubButton size="sm" isActive={pathname === item.href} render={<Link href={item.href} />}>
                <span>{item.name}</span>
              </SidebarMenuSubButton>
            </SidebarMenuSubItem>
          ))}
          {group.items.length > max && (
            <SidebarMenuSubItem>
              <SidebarMenuSubButton size="sm" render={<Link href={moreHref} />}>
                <span style={{ color: "var(--muted-foreground-faint)" }}>More pinned…</span>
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

export function Sidebar() {
  const pathname = usePathname();
  const router = useRouter();
  const params = useParams<SidebarParams>();
  const qc = useQueryClient();
  const { user } = useAuth();
  const { isMobile, setOpenMobile } = useSidebar();
  const aiEnabled = config.features.ai;
  const MAX_PINNED_DASHBOARDS = config.MAX_PINNED_DASHBOARDS;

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

  const { data: pinnedDashboardsPage } = useDashboards({ pinnedOnly: true, limit: MAX_PINNED_DASHBOARDS + 1 });
  const pinnedDashboards = pinnedDashboardsPage?.rows ?? [];
  const [pinsOpen, setPinsOpen] = usePref<boolean>(SIDEBAR_PINS_OPEN_PREF_KEY, true);
  const [viewPinsOpen, setViewPinsOpen] = usePref<boolean>(SIDEBAR_VIEW_PINS_OPEN_PREF_KEY, true);
  const { data: exploreViews } = useExploreViews();
  const pinnedGroups: Record<string, PinnedGroup> = {
    "/dashboards": {
      noun: "dashboards",
      items: pinnedDashboards.map((d) => ({ id: d.id, name: d.name, href: `/dashboards/${d.id}` })),
      open: pinsOpen,
      setOpen: setPinsOpen,
    },
    "/views": {
      noun: "views",
      items: (exploreViews ?? []).filter((v) => v.pinned).map((v) => ({ id: v.id, name: v.name, href: `/views/${v.id}` })),
      open: viewPinsOpen,
      setOpen: setViewPinsOpen,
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

  const { schemas: allSchemas, isLoading: schemasLoading, error: schemasError } = useConnectionSchemas(selected);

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
      next = fallback ? [fallback] : [];
    }
    setLoaded(next);
    setAddingSchema(false);
    setSchemaSearch("");
  }, [selected, allSchemas.join(","), params.schema]);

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
                <span
                  className="ml-auto text-[10px] group-data-[collapsible=icon]:hidden"
                  style={{ color: "var(--muted-foreground-faint)" }}
                >
                  ⌘E
                </span>
              </SidebarMenuButton>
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
                  {pinnedGroups[item.href] && (
                    <PinnedSubmenu group={pinnedGroups[item.href]!} max={MAX_PINNED_DASHBOARDS} moreHref={item.href} pathname={pathname} />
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
            <p className="text-[11.5px] mt-1 px-2" style={{ color: "var(--destructive)" }} title={schemasError.message}>
              connection error
            </p>
          )}
        </SidebarGroup>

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

        {conn && !schemasError && loaded.length > 0 && (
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

      <SidebarFooter className="border-t">
        <div className="flex items-center gap-2 px-1 py-1 group-data-[collapsible=icon]:flex-col group-data-[collapsible=icon]:items-stretch">
          <div className="min-w-0 flex-1 group-data-[collapsible=icon]:hidden">
            <p className="text-[13px] font-medium truncate" style={{ color: "var(--foreground)" }}>
              {user?.name || user?.email}
            </p>
            {user?.name && (
              <p className="text-[11px] truncate" style={{ color: "var(--muted-foreground-faint)" }}>
                {user.email}
              </p>
            )}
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
                  onClick={async () => {
                    await request.post("/api/auth/logout").catch(() => undefined);
                    qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
                    qc.setQueryData(["me"], { user: null });
                    router.replace("/login?signedOut=1");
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
