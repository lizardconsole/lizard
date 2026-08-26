import { tool } from "ai";
import { z } from "zod";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { runGuardedQuery } from "@/lib/execute";
import { substituteVariables } from "@/lib/dashboard-variables";
import type { DashboardVariable } from "@/lib/types";

export const validatableVariableSchema = z.object({
  label: z.string(),
  query: querySpecSchema,
});

export function createValidateVariableTool(variables: DashboardVariable[], actor: string) {
  return tool({
    description:
      "Run one variable's own source query for real (read-only), with dashboard variables substituted and a test search term standing in for ${q} in any [[ ... ]] autocomplete block, to confirm it executes. Call several variables in the same turn — they're independent, not sequential.",
    inputSchema: validatableVariableSchema,
    execute: async ({ query }, { abortSignal }) => {
      const substituted = substituteVariables(query.sql, [
        ...variables,
        { name: "q", label: "Search", type: "text", value: "test" },
      ]);
      try {
        await runGuardedQuery({ ...query, sql: substituted }, { actor, signal: abortSignal! });
        return { valid: true };
      } catch (e) {
        return { valid: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  });
}

export function validateVariableLabel(input: { label?: string }): string {
  return `Validating variable: ${input?.label ?? "variable"}`;
}

export function validateVariableSummary(output: unknown): string {
  return (output as { valid?: boolean })?.valid ? "valid" : "invalid";
}
