"use client";

import type { DashboardVisibility } from "@/lib/types";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Lock, Users, Globe } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { request } from "@/lib/request";
import { useAuth } from "@/components/auth-context";
import { ADMIN_TEAM } from "@/lib/auth/admin-team";

const TEAMS_PAGE_MAX = 100;
import { TeamsCombobox, type TeamOption } from "../settings/teams-combobox";

export interface DashboardShareValue {
  shared: boolean;
  teams: string[];
}

interface DashboardShareControlProps extends DashboardShareValue {
  onChange(next: DashboardShareValue): void;
}

export function useMyTeams(): TeamOption[] | undefined {
  return useQuery<TeamOption[]>({
    queryKey: ["teams", "mine"],
    queryFn: ({ signal }) => request<TeamOption[]>("/api/teams", { params: { mine: 1 }, signal }),
    select: (teams) => teams.filter((t) => t.name !== ADMIN_TEAM),
    staleTime: 60_000,
  }).data;
}

function useAssignableTeams(): TeamOption[] | undefined {
  const { isAdmin } = useAuth();
  const mine = useMyTeams();
  const all = useQuery<TeamOption[]>({
    queryKey: ["teams", "all-assignable"],
    queryFn: ({ signal }) => request<TeamOption[]>("/api/teams", { params: { pageSize: TEAMS_PAGE_MAX }, signal }),
    select: (teams) => teams.filter((t) => t.name !== ADMIN_TEAM),
    enabled: isAdmin,
    staleTime: 60_000,
  }).data;
  return isAdmin ? all : mine;
}

export function DashboardShareControl({ shared, teams, onChange }: DashboardShareControlProps) {
  const options = useAssignableTeams() ?? [];
  const ownTeams = useMyTeams() ?? [];
  const [teamTabSelected, setTeamTabSelected] = useState(false);
  const visibility: DashboardVisibility = shared ? "public" : teamTabSelected || teams.length > 0 ? "team" : "private";
  const listed = new Set(options.map((t) => t.id));
  const otherTeamIds = teams.filter((id) => !listed.has(id));

  const setVisibility = (next: DashboardVisibility) => {
    setTeamTabSelected(next === "team");
    if (next === "public") onChange({ shared: true, teams: [] });
    else if (next === "private") onChange({ shared: false, teams: [] });
    else onChange({ shared: false, teams: teams.length > 0 ? teams : ownTeams.map((t) => t.id) });
  };

  return (
    <div className="space-y-2">
      <Tabs value={visibility} onValueChange={(v) => setVisibility(v as DashboardVisibility)}>
        <TabsList size="sm">
          <TabsTrigger value="private">
            <Lock className="size-3" /> Private
          </TabsTrigger>
          <TabsTrigger value="team">
            <Users className="size-3" /> Team
          </TabsTrigger>
          <TabsTrigger value="public">
            <Globe className="size-3" /> Public
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
        {visibility === "private" && "Only you and admins can see it."}
        {visibility === "team" && "Everyone in the teams below can see every panel. Their managers can edit it."}
        {visibility === "public" && "Everyone signed in can see every panel. Only you and admins can edit it."}
      </p>
      {visibility === "team" && (
        <>
          <TeamsCombobox
            teams={options}
            value={options.filter((t) => teams.includes(t.id))}
            onChange={(next) => onChange({ shared: false, teams: [...otherTeamIds, ...next.map((t) => t.id)] })}
          />
          {otherTeamIds.length > 0 && (
            <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Also shared with {otherTeamIds.length} other team{otherTeamIds.length === 1 ? "" : "s"}.
            </p>
          )}
          {teams.length === 0 && (
            <p className="text-[11.5px]" style={{ color: "var(--destructive)" }}>
              Pick at least one team, or it stays private.
            </p>
          )}
        </>
      )}
    </div>
  );
}
