"use client";

import { z } from "zod";
import { TeamPicker } from "@/app/(app)/settings/teams-combobox";
import { useGrantingTeam } from "@/components/connections/hooks";
import { cn } from "@/lib/utils";

export const teamParamSchema = z.string().nullable().catch(null);

interface TeamFilterProps {
  value: string | null;
  onChange(teamId: string | null): void;
  className?: string;
}

export function TeamFilter({ value, onChange, className }: TeamFilterProps) {
  const selected = useGrantingTeam(value);
  return (
    <TeamPicker
      value={selected}
      onChange={(team) => onChange(team?.id ?? null)}
      placeholder="All teams"
      searchUrl="/api/connections/teams"
      className={cn("w-44 shrink-0 bg-card", className)}
    />
  );
}
