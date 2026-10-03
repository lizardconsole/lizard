import { z } from "zod";
import { createQuerySchema } from "@/hooks/query-schema";

export const useCleanupParams = createQuerySchema({
  scope: z.enum(["global", "connection"]).default("global"),
  connection: z.array(z.string()).default([]),
  target: z.enum(["currentUser", "allUsers"]).default("currentUser"),
  labels: z.coerce.boolean().default(true),
  tags: z.coerce.boolean().default(true),
  preferences: z.coerce.boolean().default(true),
  overrides: z.coerce.boolean().default(true),
  virtualFks: z.coerce.boolean().default(true),
  savedViews: z.coerce.boolean().default(true),
  comments: z.coerce.boolean().default(true),
  teamGrants: z.coerce.boolean().default(false),
  userPrefs: z.coerce.boolean().default(true),
  dashboardPins: z.coerce.boolean().default(true),
  orphanTags: z.coerce.boolean().default(true),
});

type CleanupParamsHook = ReturnType<typeof useCleanupParams>;

export type CleanupParams = CleanupParamsHook[0];
export type SetCleanupParams = CleanupParamsHook[1];

export type ActiveScope = CleanupParams["scope"];
