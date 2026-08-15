"use client";

// Dashboard visibility used to be two independently-settable controls — a
// "shared with everyone" switch plus a separate team picker — that could
// disagree with each other: pick some teams, then flip "shared with
// everyone" on, and the team grants just sat there doing nothing, still
// visible, looking like they meant something. The underlying model
// (Dashboard.shared + .teamIds, see canAccessDashboard in
// lib/auth/session.ts) only ever resolves to one of three real states —
// this makes that the UI: one exclusive choice instead of two toggles that
// can contradict each other.
import { useState } from "react";
import { Lock, Users, Globe } from "lucide-react";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { TeamsCombobox, type TeamOption } from "@/app/(app)/settings/teams-combobox";

export type DashboardVisibility = "private" | "teams" | "everyone";

export function visibilityOf(shared: boolean, teamIds: string[]): DashboardVisibility {
  if (shared) return "everyone";
  if (teamIds.length > 0) return "teams";
  return "private";
}

export function DashboardShareControl({
  shared,
  teamIds,
  onChange,
  myTeams,
}: {
  shared: boolean;
  teamIds: string[];
  onChange: (next: { shared: boolean; teamIds: string[] }) => void;
  myTeams: TeamOption[];
}) {
  // `teamIds.length > 0` alone can't tell "Teams, nothing picked yet" apart
  // from "Private" — clicking the Teams tab with an empty list would call
  // onChange with the exact same {shared:false, teamIds:[]} it already had,
  // and the derived visibility would snap straight back to Private. This
  // tracks "the user is on the Teams tab" independent of whether anything's
  // been picked, and clears itself once shared/teamIds moves elsewhere.
  const [teamsTabSelected, setTeamsTabSelected] = useState(false);
  const visibility = shared ? "everyone" : teamsTabSelected || teamIds.length > 0 ? "teams" : "private";
  const setVisibility = (next: DashboardVisibility) => {
    setTeamsTabSelected(next === "teams");
    if (next === "everyone") onChange({ shared: true, teamIds: [] });
    else if (next === "private") onChange({ shared: false, teamIds: [] });
    else onChange({ shared: false, teamIds });
  };
  // Team grants can exist from a team the current viewer doesn't personally
  // belong to (an admin editing someone else's dashboard) — keep the tab
  // reachable in that case instead of stranding the state with no matching
  // trigger, even though the combobox below it will start out empty of
  // choices to add.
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
