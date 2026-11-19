"use client";

import type { PagedRows } from "@/lib/types/route";
import type { CSSProperties } from "react";
import Link from "next/link";
import { z } from "zod";
import { useQuery } from "@tanstack/react-query";
import { Search, UserPlus } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/pagination";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Badge } from "@/components/ui/badge";
import { TagsFilter } from "@/components/ui/tags-filter";
import { tagColorFor, tagChipStyle } from "@/lib/data/tag-colors";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnection } from "@/components/connections/use-connections";
import { UserCombobox, useUser } from "./user-combobox";
import { teamPageHref } from "./team-page-params";
import { request } from "@/lib/request";
import { createQuerySchema } from "@/hooks/query-schema";
import { config } from "@/config/client";
import { ADMIN_TEAM } from "@/lib/auth/admin-team";

const TEAMS_QUERY_KEY = ["teams"] as const;

interface TeamRow {
  id: string;
  name: string;
  label: string;
  tags: string[];
  createdAt: string;
  memberCount: number;
  grantCount: number;
}

interface TeamCardProps {
  team: TeamRow;
  href: string;
  onTagClick?(tag: string): void;
}

function TeamCard({ team, href, onTagClick }: TeamCardProps) {
  const tagColor = team.tags.length > 0 ? tagColorFor(team.tags).border : null;

  return (
    <Link
      href={href}
      className="block h-full rounded-xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
    >
      <Card
        className="group h-full p-4 space-y-2 border border-l ring-0 transition-shadow duration-200 ease-out hover:ring-1 hover:ring-(--card-tag)"
        style={
          {
            "--card-tag": tagColor ?? "var(--primary)",
            borderLeftColor: tagColor ?? "var(--border)",
          } as CSSProperties
        }
      >
        <div className="min-w-0">
          <span className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
            {team.label}
          </span>
          {team.label !== team.name && (
            <span className="code text-[11px] ml-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
              {team.name}
            </span>
          )}
          <p className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
            {team.memberCount} member{team.memberCount !== 1 ? "s" : ""} · {team.grantCount} connection
            {team.grantCount !== 1 ? "s" : ""} granted
          </p>
          {team.tags.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin">
              {team.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="shrink-0 cursor-pointer hover:opacity-80"
                  style={tagChipStyle(tag)}
                  onClick={(e) => {
                    e.preventDefault();
                    onTagClick?.(tag);
                  }}
                >
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>
      </Card>
    </Link>
  );
}

const useTeamsParams = createQuerySchema({
  q: z.string().default(""),
  tags: z.array(z.string()).default([]),
  connection: z.string().default(""),
  member: z.string().default(""),
  page: z.coerce.number().default(0),
  user: z.array(z.string()).default([]),
});

interface AddingUsersBannerProps {
  userIds: string[];
  onCancel(): void;
}

function AddingUsersBanner({ userIds, onCancel }: AddingUsersBannerProps) {
  const { user } = useUser(userIds.length === 1 ? userIds[0] : undefined);
  const who = userIds.length === 1 ? (user ? user.name || user.email : "this user") : `${userIds.length} users`;

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted px-3 py-2 text-[12.5px]">
      <span style={{ color: "var(--muted-foreground)" }}>
        <UserPlus className="mr-1.5 inline size-3.5 align-[-2px]" />
        Pick a team to add <span className="font-medium text-foreground">{who}</span> to.
      </span>
      <Button variant="ghost" size="sm" onClick={onCancel}>
        Cancel
      </Button>
    </div>
  );
}

export function TeamsTab() {
  const PAGE_SIZE = config.DEFAULT_PAGE_SIZE;
  const { isAdmin } = useAuth();

  const [{ q: search, tags: tagFilter, connection: connectionFilter, member: memberFilter, page: pageParam, user: userParam }, setParams] =
    useTeamsParams({
      debounce: 200,
    });
  const [, setParamsNow] = useTeamsParams();
  const addingUserIds = config.auth.mode === "sso" ? [] : userParam;
  const teamHref = (team: TeamRow) =>
    addingUserIds.length > 0 && team.name !== ADMIN_TEAM
      ? teamPageHref(team.id, { add: "true", user: addingUserIds })
      : `/settings/teams/${team.id}`;
  const page = Math.max(1, pageParam || 1);
  const { connection: connectionFilterInfo } = useConnection(connectionFilter || undefined);
  const { user: memberFilterInfo } = useUser(memberFilter || undefined);

  const { data: allTags = [] } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => request("/api/teams/tags"),
  });

  const { data, isLoading } = useQuery<PagedRows<TeamRow>>({
    queryKey: [...TEAMS_QUERY_KEY, search, tagFilter, connectionFilter, memberFilter, page],
    queryFn: ({ signal }) =>
      request.page<TeamRow>("/api/teams", {
        params: {
          q: search,
          tags: tagFilter,
          connection: connectionFilter || undefined,
          member: memberFilter || undefined,
          page,
          pageSize: PAGE_SIZE,
        },
        signal,
      }),
  });
  const teams = data?.rows ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  const handleTagClick = (tag: string) => {
    const next = tagFilter.includes(tag) ? tagFilter.filter((t) => t !== tag) : [...tagFilter, tag];
    setParams({ tags: next, page: null });
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold">Teams</h2>
        <p className="text-[13px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
          {isAdmin
            ? "Grant connection access once per team instead of once per person. Members inherit every connection their team can read or write."
            : "Teams you manage. Members inherit every connection the team can read or write."}
        </p>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <InputGroup className="w-full sm:max-w-64">
            <InputGroupAddon>
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput value={search} onChange={(e) => setParams({ q: e.target.value, page: null })} placeholder="Search teams…" />
          </InputGroup>
          <ConnectionPicker
            value={connectionFilterInfo}
            onChange={(c) => setParams({ connection: c?.id ?? null, page: null })}
            placeholder="Any connection"
            className="w-full sm:w-auto bg-card"
          />
          {isAdmin && (
            <UserCombobox
              value={memberFilterInfo}
              onChange={(u) => setParams({ member: u?.id ?? null, page: null })}
              placeholder="Any member…"
              className="w-full sm:w-56 bg-card"
            />
          )}
        </div>
        {isAdmin && (
          <Button className="w-full sm:w-auto" nativeButton={false} render={<Link href="/settings/teams/create" />}>
            + New team
          </Button>
        )}
      </div>

      {addingUserIds.length > 0 && <AddingUsersBanner userIds={addingUserIds} onCancel={() => setParamsNow({ user: null })} />}

      <TagsFilter tags={allTags} value={tagFilter} onChange={(next) => setParams({ tags: next, page: null })} />

      {isLoading ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </p>
      ) : teams.length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {search
            ? "No teams match that search."
            : isAdmin
              ? "No teams yet."
              : "You don't manage any teams yet — ask an admin to add you as a manager."}
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {teams.map((t) => (
            <TeamCard key={t.id} team={t} href={teamHref(t)} onTagClick={handleTagClick} />
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          <span>
            Showing {(page - 1) * PAGE_SIZE + 1}–{Math.min(page * PAGE_SIZE, total)} of {total}
          </span>
          <Pagination page={page} total={totalPages} onChange={(p) => setParams({ page: p })} />
        </div>
      )}
    </div>
  );
}
