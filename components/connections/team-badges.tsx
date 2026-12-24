"use client";

import { Users } from "lucide-react";
import type { ConnectionTeam } from "@/lib/types";
import { Badge } from "@/components/ui/badge";

interface TeamBadgesProps {
  teams: ConnectionTeam[] | undefined;
  onTeamClick?(teamId: string): void;
}

export function TeamBadges({ teams, onTeamClick }: TeamBadgesProps) {
  if (!teams?.length) return null;
  return (
    <div className="flex flex-wrap gap-1">
      {teams.map((team) => (
        <Badge
          key={team.id}
          variant="outline"
          className="pointer-events-auto gap-1 font-normal cursor-pointer hover:opacity-80"
          title={`${team.label} has ${team.access} access`}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            onTeamClick?.(team.id);
          }}
        >
          <Users className="size-3" />
          {team.label}
          <span className="text-muted-foreground-faint">· {team.access}</span>
        </Badge>
      ))}
    </div>
  );
}
