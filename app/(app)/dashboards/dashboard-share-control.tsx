"use client";

import { useState } from "react";
import { Lock, Users, Globe } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TeamsCombobox, type TeamOption } from "../settings/teams-combobox";

export type DashboardVisibility = "private" | "teams" | "everyone";

export function visibilityOf(shared: boolean, teamIds: string[]): DashboardVisibility {
  if (shared) return "everyone";
  if (teamIds.length > 0) return "teams";
  return "private";
}

export interface DashboardShareValue {
  shared: boolean;
  teamIds: string[];
}

interface DashboardShareControlProps extends DashboardShareValue {
  onChange: (next: DashboardShareValue) => void;
  myTeams: TeamOption[];
}

export function DashboardShareControl({ shared, teamIds, onChange, myTeams }: DashboardShareControlProps) {
  const [teamsTabSelected, setTeamsTabSelected] = useState(false);
  const visibility = shared ? "everyone" : teamsTabSelected || teamIds.length > 0 ? "teams" : "private";
  const setVisibility = (next: DashboardVisibility) => {
    setTeamsTabSelected(next === "teams");
    if (next === "everyone") onChange({ shared: true, teamIds: [] });
    else if (next === "private") onChange({ shared: false, teamIds: [] });
    else onChange({ shared: false, teamIds });
  };

  const showTeamsTab = myTeams.length > 0 || teamIds.length > 0;

  return (
    <div className="space-y-2">
      <Tabs value={visibility} onValueChange={(v) => setVisibility(v as DashboardVisibility)}>
        <TabsList size="sm">
          <TabsTrigger value="private">
            <Lock className="size-3" /> Private
          </TabsTrigger>
          {showTeamsTab && (
            <TabsTrigger value="teams">
              <Users className="size-3" /> Teams
            </TabsTrigger>
          )}
          <TabsTrigger value="everyone">
            <Globe className="size-3" /> Everyone
          </TabsTrigger>
        </TabsList>
      </Tabs>
      <p className="text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
        {visibility === "private" && "Only you (or an admin) can see or open it."}
        {visibility === "teams" && "Members of the teams below (plus you and admins) can see or open it."}
        {visibility === "everyone" && "Every signed-in user can see or open it."}
      </p>
      {visibility === "teams" && (
        <TeamsCombobox
          teams={myTeams}
          value={myTeams.filter((t) => teamIds.includes(t.id))}
          onChange={(next) => onChange({ shared: false, teamIds: next.map((t) => t.id) })}
        />
      )}
    </div>
  );
}
