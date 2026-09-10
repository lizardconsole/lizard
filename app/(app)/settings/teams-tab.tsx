"use client";

import { useState } from "react";
import Link from "next/link";
import { z } from "zod";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, Search } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/pagination";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Badge } from "@/components/ui/badge";
import { TagFilterBar } from "@/components/ui/tag-filter-bar";
import { tagColorFor, tagChipStyle } from "@/lib/data/tag-colors";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnection } from "@/components/connections/use-connections";
import { UserCombobox, useUser } from "./user-combobox";
import { AccessGrantsEditor } from "./access-grants-editor";
import { TeamMembersModal } from "./team-members-modal";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";
import { createQuerySchema } from "@/hooks/use-query-schema";
import { config } from "@/config/client";

const TEAMS_QUERY_KEY = ["teams"] as const;

interface TeamRow {
  id: string;
  name: string;
  tags: string[];
  createdAt: string;
  memberCount: number;
  grantCount: number;
}

function TeamCard({
  team,
  isAdmin,
  onTagClick,
}: {
  team: TeamRow;
  isAdmin: boolean;
  onTagClick?: (tag: string) => void;
}) {
  const qc = useQueryClient();
  const [managingMembers, setManagingMembers] = useState(false);
  const [managingGrants, setManagingGrants] = useState(false);
  const confirmDelete = useConfirm({
    description: "Members lose whatever connections and dashboards this team granted them. This can't be undone.",
    confirmLabel: "Delete team",
  });

  const del = useMutation({
    mutationFn: () => request.del(`/api/teams/${team.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY }),
  });

  const tagColor = team.tags.length > 0 ? tagColorFor(team.tags).border : null;

  return (
    <Card className="p-4 space-y-2 border border-l ring-0" style={{ borderLeftColor: tagColor ?? "var(--border)" }}>
      <div className="flex flex-wrap items-start gap-3">
        <div className="flex-1 min-w-0">
          <span className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
            {team.name}
          </span>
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
                  onClick={() => onTagClick?.(tag)}
                >
                  {tag}
                </Badge>
              ))}
            </div>
          )}
        </div>
        {isAdmin && (
          <div className="flex items-center justify-end gap-1.5 w-full sm:w-auto sm:shrink-0">
            <Button
              variant="secondary"
              size="icon-sm"
              title="Edit"
              nativeButton={false}
              render={<Link href={`/settings/teams/${team.id}/edit`} />}
            >
              <Pencil className="size-3.5" />
            </Button>
            <Button
              variant="secondary"
              size="sm"
              style={{ color: "var(--destructive)" }}
              onClick={async () => {
                if (!(await confirmDelete(`Delete "${team.name}"?`))) return;
                del.mutate();
              }}
            >
              Delete
            </Button>
          </div>
        )}
      </div>

      <div className="flex justify-end gap-2">
        <Button variant="secondary" size="sm" className="text-[12px]" onClick={() => setManagingMembers(true)}>
          Manage members
        </Button>
        <Button variant="secondary" size="sm" className="text-[12px]" onClick={() => setManagingGrants(true)}>
          Manage grants
        </Button>
      </div>

      <TeamMembersModal
        open={managingMembers}
        onOpenChange={setManagingMembers}
        teamId={team.id}
        invalidateQueryKey={[...TEAMS_QUERY_KEY]}
      />
      <AccessGrantsEditor
        open={managingGrants}
        onOpenChange={setManagingGrants}
        basePath={`/api/teams/${team.id}/grants`}
        invalidateQueryKey={[...TEAMS_QUERY_KEY]}
      />
    </Card>
  );
}

const useTeamsParams = createQuerySchema({
  q: z.string().default(""),
  tags: z.array(z.string()).default([]),
  connection: z.string().default(""),
  member: z.string().default(""),
  page: z.coerce.number().default(0),
});

export function TeamsTab() {
  const PAGE_SIZE = config.DEFAULT_PAGE_SIZE;
  const { isAdmin } = useAuth();

  const [{ q: search, tags: tagFilter, connection: connectionFilter, member: memberFilter, page: pageParam }, setParams] =
    useTeamsParams(300);
  const page = Math.max(1, pageParam || 1);
  const { connection: connectionFilterInfo } = useConnection(connectionFilter || undefined);
  const { user: memberFilterInfo } = useUser(memberFilter || undefined);

  const { data: allTags = [] } = useQuery<string[]>({
    queryKey: ["teams", "tags"],
    queryFn: () => request("/api/teams/tags"),
  });

  // Admin gets every team; a team manager gets only what they manage — the
  // route (GET /api/teams) does the scoping, this just renders whatever
  // comes back.
  const { data, isLoading } = useQuery<{ rows: TeamRow[]; total: number }>({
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
            <InputGroupInput
              value={search}
              onChange={(e) => setParams({ q: e.target.value, page: null })}
              placeholder="Search teams by name…"
            />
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

      <TagFilterBar tags={allTags} value={tagFilter} onChange={(next) => setParams({ tags: next, page: null })} />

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
            <TeamCard key={t.id} team={t} isAdmin={isAdmin} onTagClick={handleTagClick} />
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
