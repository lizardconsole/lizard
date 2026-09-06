"use client";

import { useEffect, useState, type CSSProperties } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Sparkles,
  LayoutDashboard,
  ScrollText,
  Settings,
  Search,
  X,
  type LucideIcon,
} from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { config } from "@/config/client";
import { useConnections, type ConnectionOption } from "@/components/connections/use-connections";
import { useConnectionTags } from "./settings/use-connection-tags";
import { useDebounced } from "@/hooks/use-debounced";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ChipSelect } from "@/components/ui/chip-select";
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
  { href: "/explore/ai", icon: Sparkles, label: "Ask AI", desc: "Query in plain English" },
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

export function HomeContent() {
  const { user } = useAuth();
  const aiEnabled = config.features.ai;
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const {
    data: visible = [],
    isLoading,
    isFetching,
  } = useConnections({ term: debouncedSearch, tags: tagFilter, limit: config.DEFAULT_PAGE_SIZE });
  const [totalVisible, setTotalVisible] = useState<number | null>(null);
  useEffect(() => {
    if (debouncedSearch === "" && !isFetching) setTotalVisible(visible.length);
  }, [debouncedSearch, isFetching, visible]);
  const truncated = debouncedSearch === "" && totalVisible !== null && totalVisible >= config.DEFAULT_PAGE_SIZE;
  const allTags = useConnectionTags();
  const quickLinks = QUICK_LINKS.filter((q) => aiEnabled || q.href !== "/explore/ai");

  return (
    <div className="container mx-auto">
      <div className="flex items-center gap-3 mb-1">
        <SidebarTrigger variant="secondary" className="shrink-0 md:hidden" />
        {/* eslint-disable-next-line @next/next/no-img-element -- static asset, no next/image benefit */}
        <img src="/icon-64.png" alt="" width={30} height={30} />
        <h1 className="text-2xl font-semibold tracking-tight">
          {greeting()}
          {user?.name ? `, ${user.name.split(" ")[0]}` : ""}
        </h1>
      </div>
      <p className="text-[14.5px] mb-8" style={{ color: "var(--muted-foreground)" }}>
        Your Postgres, MySQL, and MongoDB fleet, browsable, editable, and queryable — without writing a line of SQL.
      </p>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-10">
        {quickLinks.map((q) => (
          <Link key={q.href} href={q.href} className="block h-full">
            <Card className="p-0 h-full hover:bg-accent/40 transition-colors">
              <div className="px-4 py-4">
                <q.icon className="size-5" style={{ color: "var(--muted-foreground)" }} />
                <div className="text-[13px] font-medium mt-2">{q.label}</div>
                <div className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
                  {q.desc}
                </div>
              </div>
            </Card>
          </Link>
        ))}
      </div>

      <div className="flex items-center justify-between mb-3">
        <h2
          className="text-[13px] font-semibold uppercase tracking-wider"
          style={{ color: "var(--muted-foreground-faint)" }}
        >
          Your databases
        </h2>
        <Button variant="secondary" size="sm" nativeButton={false} render={<Link href="/settings/connections" />}>
          Manage connections
        </Button>
      </div>

      <div className="flex items-start gap-2 mb-3 flex-wrap">
        <InputGroup className="max-w-72">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Search your databases…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          {search && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton size="icon-xs" title="Clear" aria-label="Clear" onClick={() => setSearch("")}>
                <X />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        {allTags.length > 0 && (
          <>
            <ChipSelect
              multiple
              items={allTags}
              getKey={(t) => t}
              getTitle={(t, active) => (active ? `Stop filtering by ${t}` : `Filter to ${t}`)}
              value={tagFilter}
              onChange={setTagFilter}
              className="flex-1"
            />
            {tagFilter.length > 0 && (
              <Button variant="ghost" size="sm" onClick={() => setTagFilter([])}>
                Clear
              </Button>
            )}
          </>
        )}
      </div>

      {isLoading && (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" aria-hidden>
          {range(0, 6).map((i) => (
            <ConnectionCardSkeleton key={i} />
          ))}
        </div>
      )}

      {!isLoading && tagFilter.length === 0 && !search && visible.length === 0 && (
        <Card className="px-6 py-10 text-center">
          <p className="text-[14px] mb-1">No connections yet</p>
          <p className="text-[13px] mb-4" style={{ color: "var(--muted-foreground)" }}>
            Add your first database in Settings to get a browsable console in seconds.
          </p>
          <Button nativeButton={false} render={<Link href="/settings/connections" />}>
            + Add connection
          </Button>
        </Card>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
        {visible.map((c) => (
          <ConnectionCard key={c.id} connection={c} />
        ))}
      </div>
      {visible.length === 0 && (tagFilter.length > 0 || search) && (
        <p className="text-[13px] py-6 text-center" style={{ color: "var(--muted-foreground)" }}>
          No connections match
          {tagFilter.length > 0 ? ` ${tagFilter.map((t) => `"${t}"`).join(" and ")}` : " your search"}.
        </p>
      )}
      {truncated && (
        <p className="text-[12px] pt-3 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
          Showing the first {config.DEFAULT_PAGE_SIZE} — search to find more.
        </p>
      )}
    </div>
  );
}

function ConnectionCard({ connection: c }: { connection: ConnectionOption }) {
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
          <div
            className="shrink-0 grid place-items-center size-10 rounded-lg border"
            style={{ borderColor: "var(--border)", background: "var(--muted)" }}
          >
            <EngineIcon engine={c.engine} className="size-6" />
          </div>

          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="font-semibold text-[14px] truncate">{c.name}</span>
              <Badge variant="secondary" className="shrink-0">
                {ENGINE_LABELS[c.engine]}
              </Badge>
            </div>

            <div className="text-[12.5px] mt-1 code truncate" style={{ color: "var(--muted-foreground)" }}>
              {c.database}
            </div>
            {c.tags?.length > 0 && (
              <div className="flex items-center gap-1 flex-wrap mt-1.5">
                {c.tags.map((tag) => (
                  <Badge key={tag} variant="secondary" className="shrink-0" style={tagChipStyle(tag)}>
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </div>
          <ChevronRight
            className="size-4 mt-0.5 shrink-0 opacity-0 -translate-x-1 transition-all group-hover:opacity-100 group-hover:translate-x-0"
            style={{ color: "var(--muted-foreground-faint)" }}
          />
        </div>
      </Card>
    </Link>
  );
}
