"use client";

import type { IdParams } from "@/lib/types/route";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronLeft, Pencil, ShieldCheck, Trash2 } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { tagChipStyle } from "@/lib/data/tag-colors";
import { ADMIN_TEAM } from "@/lib/auth/admin-team";
import { TeamMembersEditor, useTeamMembers } from "../../team-members-editor";
import { ConnectionGrantsEditor, useTeamGrants } from "../../access-grants-editor";
import { TEAM_TABS, useTeamPageParams, type TeamTab } from "../../team-page-params";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";

const TEAMS_QUERY_KEY = ["teams"] as const;

const TAB_LABEL: Record<TeamTab, string> = {
  members: "Members",
  connections: "Connection access",
};

interface TeamRow {
  id: string;
  name: string;
  label: string;
  tags: string[];
}

export default function TeamDetailPage() {
  const { id } = useParams<IdParams>();
  const { user, isAdmin, loading } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const canManageTeam = isAdmin || !!user?.teams.some((t) => t.id === id && t.role === "manager");
  useRequireAccess(canManageTeam, { loading, fallback: "/settings/teams" });
  const [{ tab }] = useTeamPageParams();

  const { data: team, isLoading } = useQuery<TeamRow>({
    queryKey: ["teams", "byId", id],
    queryFn: ({ signal }) => request<TeamRow>(`/api/teams/${id}`, { signal }),
    enabled: canManageTeam,
  });

  const confirmDelete = useConfirm({
    description: "Members lose whatever connections and dashboards this team granted them. This can't be undone.",
    confirmLabel: "Delete team",
  });

  const del = useMutation({
    mutationFn: () => request.del(`/api/teams/${id}`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: TEAMS_QUERY_KEY });
      router.push("/settings/teams");
    },
  });

  if (loading || !canManageTeam) return null;

  if (isLoading || !team) {
    return (
      <div className="container space-y-4">
        <Skeleton className="h-8 w-56" />
        <Skeleton className="h-96 rounded-xl" />
      </div>
    );
  }

  const isAdminTeam = team.name === ADMIN_TEAM;

  return (
    <div className="container space-y-6">
      <div>
        <Link
          href="/settings/teams"
          className="mb-2 inline-flex items-center gap-1 text-[12.5px] hover:underline"
          style={{ color: "var(--muted-foreground)" }}
        >
          <ChevronLeft className="size-3.5" />
          Teams
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              {isAdminTeam && <ShieldCheck className="size-5 shrink-0" style={{ color: "var(--primary)" }} />}
              <h2 className="truncate text-xl font-semibold">{team.label}</h2>
              {team.label !== team.name && (
                <code className="rounded bg-muted px-1.5 py-0.5 text-[11.5px]" style={{ color: "var(--muted-foreground)" }}>
                  {team.name}
                </code>
              )}
            </div>
            {team.tags.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1">
                {team.tags.map((tag) => (
                  <span key={tag} className="tag" style={{ ...tagChipStyle(tag), fontSize: 11 }}>
                    {tag}
                  </span>
                ))}
              </div>
            )}
          </div>
          {isAdmin && (
            <div className="flex items-center gap-1">
              <Button variant="secondary" size="sm" nativeButton={false} render={<Link href={`/settings/teams/${team.id}/edit`} />}>
                <Pencil className="size-3.5" />
                Edit
              </Button>
              {!isAdminTeam && (
                <Button
                  variant="ghost"
                  size="sm"
                  style={{ color: "var(--destructive)" }}
                  onClick={async () => {
                    if (!(await confirmDelete(`Delete "${team.label}"?`))) return;
                    del.mutate();
                  }}
                >
                  <Trash2 className="size-3.5" />
                  Delete
                </Button>
              )}
            </div>
          )}
        </div>
      </div>

      <div className="space-y-3">
        {!isAdminTeam && <TeamTabs teamId={team.id} />}
        <Card className="p-5">
          {isAdminTeam || tab === "members" ? (
            <TeamMembersEditor teamId={team.id} fullAccess={isAdminTeam} invalidateQueryKey={[...TEAMS_QUERY_KEY]} />
          ) : (
            <ConnectionGrantsEditor teamId={team.id} invalidateQueryKey={[...TEAMS_QUERY_KEY]} />
          )}
        </Card>
      </div>
    </div>
  );
}

interface TeamTabsProps {
  teamId: string;
}

function TeamTabs({ teamId }: TeamTabsProps) {
  const [{ tab }, setParams] = useTeamPageParams();
  const { data: members } = useTeamMembers(teamId);
  const { data: grants } = useTeamGrants(teamId);
  const counts: Record<TeamTab, number | undefined> = { members: members?.length, connections: grants?.length };

  function switchTab(next: TeamTab) {
    if (next === tab) return;
    setParams({ tab: next, q: null, page: null, role: null, access: null, add: null, edit: null, grant: null, created: null });
  }

  return (
    <Tabs value={tab} onValueChange={(v) => switchTab(v as TeamTab)}>
      <TabsList variant="line">
        {TEAM_TABS.map((t) => (
          <TabsTrigger key={t} value={t} className="px-3">
            {TAB_LABEL[t]}
            {counts[t] !== undefined && (
              <span className="rounded-full bg-muted px-1.5 text-[11px] font-medium tabular-nums text-muted-foreground">
                {counts[t].toLocaleString()}
              </span>
            )}
          </TabsTrigger>
        ))}
      </TabsList>
    </Tabs>
  );
}
