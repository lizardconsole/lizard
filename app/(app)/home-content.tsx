"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import { z } from "zod";
import { ChevronRight, Sparkles, LayoutDashboard, ScrollText, Settings, Search, X, type LucideIcon } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { config } from "@/config/client";
import { useConnections, useConnectionTeams, type ConnectionOption } from "@/components/connections/hooks";
import { TeamFilter, teamParamSchema } from "@/components/connections/team-filter";
import { TeamBadges } from "@/components/connections/team-badges";
import type { ConnectionTeam } from "@/lib/types";
import { useConnectionTags } from "./settings/hooks";
import { useDashboardsHref } from "@/components/charts/hooks";
import { createQuerySchema } from "@/hooks/query-schema";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { EngineFilter, engineParamSchema } from "@/components/connections/engine-filter";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { TagsFilter } from "@/components/ui/tags-filter";
import { ConnectionCardSkeleton } from "@/components/skeleton";
import { SidebarTrigger } from "@/components/ui/sidebar";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { tagColorFor, tagChipStyle } from "@/lib/data/tag-colors";
import { range } from "@/lib/utils";

function greeting() {
  const h = new Date().getHours();
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

interface QuickLink {
  href: string;
  icon: LucideIcon;
  label: string;
  desc: string;
}

const QUICK_LINKS: QuickLink[] = [
  { href: "/ai", icon: Sparkles, label: "Ask AI", desc: "Query in plain English" },
  {
    href: "/dashboards",
    icon: LayoutDashboard,
    label: "Dashboards",
    desc: "Saved charts across databases",
  },
  {
    href: "/audit",
    icon: ScrollText,
    label: "Audit log",
    desc: "Every query and write",
  },
  {
    href: "/settings/connections",
    icon: Settings,
    label: "Settings",
    desc: "Connections and users",
  },
];

const useHomeParams = createQuerySchema({
  q: z.string().default(""),
  tags: z.array(z.string()).default([]),
  engine: engineParamSchema,
  team: teamParamSchema,
});

export function HomeContent() {
  const { user } = useAuth();
  const aiEnabled = config.features.ai;
  const [{ q: search, tags: tagFilter, engine, team }, setParams] = useHomeParams({ debounce: 200 });
  const {
    data: visible = [],
    isLoading,
    isFetching,
  } = useConnections({
    term: search,
    tags: tagFilter,
    engine,
    team,
    limit: config.DEFAULT_PAGE_SIZE,
  });
  const teamsByConnection = useConnectionTeams(visible.map((c) => c.id));
  const [totalVisible, setTotalVisible] = useState<number | null>(null);
  useEffect(() => {
    if (search === "" && !engine && !team && !isFetching) setTotalVisible(visible.length);
  }, [search, engine, team, isFetching, visible]);
  const truncated = search === "" && !engine && !team && totalVisible !== null && totalVisible >= config.DEFAULT_PAGE_SIZE;
  const allTags = useConnectionTags();
  const quickLinks = QUICK_LINKS.filter((q) => aiEnabled || q.href !== "/ai");
  const dashboardsHref = useDashboardsHref();

  const handleTagClick = (tag: string) => {
    const next = tagFilter.includes(tag) ? tagFilter.filter((t) => t !== tag) : [...tagFilter, tag];
    setParams({ tags: next });
  };

  return (
    <div className="container mx-auto">
      <div className="flex items-center gap-3 mb-1">
        <SidebarTrigger variant="secondary" className="shrink-0 md:hidden" />
        <img src="/icon-64.png" alt="" width={30} height={30} />
        <h1 className="text-2xl font-semibold tracking-tight">
          {greeting()}
          {user?.name ? `, ${user.name.split(" ")[0]}` : ""}
        </h1>
      </div>
      <p className="text-[14.5px] mb-8 text-muted-foreground">
        Your Postgres, MySQL, and MongoDB fleet, browsable, editable, and queryable — without writing a line of SQL.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-10">
        {quickLinks.map((q) => (
          <Link key={q.href} href={q.href === "/dashboards" ? dashboardsHref : q.href} className="block h-full">
            <Card className="p-0 h-full hover:bg-accent/40 transition-colors">
              <div className="px-4 py-4">
                <q.icon className="size-5 text-muted-foreground" />
                <div className="text-[13px] font-medium mt-2">{q.label}</div>
                <div className="text-[11.5px] mt-0.5 text-muted-foreground-faint">{q.desc}</div>
              </div>
            </Card>
          </Link>
        ))}
      </div>

      <h2 className="mb-3 text-[13px] font-semibold uppercase tracking-wider text-muted-foreground-faint">Your databases</h2>

      <div className="mb-3 flex flex-wrap items-center gap-2 sm:gap-3">
        <InputGroup className="w-full sm:w-auto sm:min-w-48 sm:max-w-96 sm:flex-1">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search your databases…" value={search} onChange={(e) => setParams({ q: e.target.value })} />
          {search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" title="Clear" aria-label="Clear" onClick={() => setParams({ q: null })}>
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <TeamFilter value={team} onChange={(next) => setParams({ team: next })} className="max-sm:w-auto max-sm:flex-1" />
        <EngineFilter value={engine} onChange={(next) => setParams({ engine: next })} className="max-sm:w-auto max-sm:flex-1" />
        <Button
          variant="secondary"
          className="shrink-0 max-sm:w-full sm:ml-auto"
          nativeButton={false}
          render={<Link href="/settings/connections" />}
        >
          Manage connections
        </Button>
      </div>

      <TagsFilter tags={allTags} value={tagFilter} onChange={(next) => setParams({ tags: next })} />

      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-hidden>
          {range(0, 6).map((i) => (
            <ConnectionCardSkeleton key={i} />
          ))}
        </div>
      )}

      {!isLoading && tagFilter.length === 0 && !search && !engine && !team && visible.length === 0 && (
        <Card className="px-6 py-10 text-center">
          <p className="text-[14px] mb-1">No connections yet</p>
          <p className="text-[13px] mb-4 text-muted-foreground">
            Add your first database in Settings to get a browsable console in seconds.
          </p>
          <Button nativeButton={false} render={<Link href="/settings/connections" />}>
            + Add connection
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {visible.map((c) => (
          <ConnectionCard
            key={c.id}
            connection={c}
            teams={teamsByConnection[c.id]}
            onTagClick={handleTagClick}
            onTeamClick={(id) => setParams({ team: id })}
          />
        ))}
      </div>
      {!isLoading && visible.length === 0 && (tagFilter.length > 0 || search || engine || team) && (
        <p className="text-[13px] py-6 text-center text-muted-foreground">No connections match these filters.</p>
      )}
      {truncated && (
        <p className="text-[12px] pt-3 text-center text-muted-foreground-faint">
          Showing the first {config.DEFAULT_PAGE_SIZE} — search to find more.
        </p>
      )}
    </div>
  );
}

interface ConnectionCardProps {
  connection: ConnectionOption;
  teams: ConnectionTeam[] | undefined;
  onTagClick?: ((tag: string) => void) | undefined;
  onTeamClick(teamId: string): void;
}

function ConnectionCard({ connection: c, teams, onTagClick, onTeamClick }: ConnectionCardProps) {
  const tagColor = c.tags?.length > 0 ? tagColorFor(c.tags).border : null;
  return (
    <Link
      href={`/browse/${c.name}`}
      className="block rounded-xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <Card
        className="group p-0 h-full border border-l ring-0 transition-shadow duration-200 ease-out hover:ring-1 hover:ring-(--card-tag)"
        style={
          {
            "--card-tag": tagColor ?? "var(--primary)",
            borderLeftColor: tagColor ?? "var(--border)",
          } as CSSProperties
        }
      >
        <div className="px-5 py-4 flex items-start gap-3">
          <div className="shrink-0 grid place-items-center size-10 rounded-lg border border-border bg-muted">
            <EngineIcon engine={c.engine} className="size-6" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[14px] truncate">{c.label}</span>
              <Badge variant="secondary" className="shrink-0">
                {ENGINE_LABELS[c.engine]}
              </Badge>
            </div>

            <div className="text-[12.5px] mt-1 code truncate text-muted-foreground">{c.database}</div>
            {c.tags?.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap mt-1.5">
                {c.tags.map((tag) => (
                  <Badge
                    key={tag}
                    variant="secondary"
                    className="shrink-0 cursor-pointer hover:opacity-80"
                    style={tagChipStyle(tag)}
                    onClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      onTagClick?.(tag);
                    }}
                  >
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
            <div className="mt-1.5">
              <TeamBadges teams={teams} onTeamClick={onTeamClick} />
            </div>
          </div>
          <ChevronRight className="size-4 mt-0.5 shrink-0 opacity-0 -translate-x-1 transition-all group-hover:opacity-100 group-hover:translate-x-0 text-muted-foreground-faint" />
        </div>
      </Card>
    </Link>
  );
}
