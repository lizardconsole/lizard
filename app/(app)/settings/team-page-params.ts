"use client";

import { z } from "zod";
import { createQuerySchema } from "@/hooks/query-schema";
import { search, type QueryParams } from "@/lib/query-string";

export const TEAM_TABS = ["members", "connections"] as const;

export type TeamTab = (typeof TEAM_TABS)[number];

export const useTeamPageParams = createQuerySchema({
  tab: z.enum(TEAM_TABS).default("members"),
  q: z.string().default(""),
  page: z.coerce.number().int().min(1).default(1),
  role: z.enum(["manager", "editor", "reader"]).nullable().default(null),
  access: z.enum(["read", "write"]).nullable().default(null),
  add: z.stringbool().default(false),
  edit: z.string().default(""),
  grant: z.stringbool().default(false),
  created: z.string().default(""),
  user: z.array(z.string()).default([]),
});

export const SEARCH_DEBOUNCE_MS = 200;

export function teamPageHref(teamId: string, params: QueryParams): string {
  return `/settings/teams/${teamId}${search(params)}`;
}
