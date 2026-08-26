import { tool } from "ai";
import { z } from "zod";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { runGuardedQuery } from "@/lib/execute";
import { substituteVariables, withAiValidationProbes } from "@/lib/dashboard-variables";
import type { DashboardVariable } from "@/lib/types";

export const validatablePanelSchema = z.object({
  title: z.string(),
  query: querySpecSchema,
});

export function createValidatePanelTool(variables: DashboardVariable[], actor: string) {
  return tool({
    description:
      "Run one panel's query for real (read-only), with its variables substituted, to confirm it executes. Call several panels in the same turn — they're independent, not sequential.",
    inputSchema: validatablePanelSchema,
    execute: async ({ query }, { abortSignal }) => {
      const substituted = substituteVariables(query.sql, withAiValidationProbes(variables));
      try {
        await runGuardedQuery({ ...query, sql: substituted }, { actor, signal: abortSignal! });
        return { valid: true };
      } catch (e) {
        return { valid: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  });
}

export function validatePanelLabel(input: { title?: string }): string {
  return `Validating: ${input?.title ?? "panel"}`;
}

export function validatePanelSummary(output: unknown): string {
  return (output as { valid?: boolean })?.valid ? "valid" : "invalid";
}
