import assert from "node:assert";
import { tool } from "ai";
import { z } from "zod";
import { querySpecSchema } from "@/lib/schemas/block-spec";
import { runGuardedQuery } from "@/lib/execute";
import { substituteVariables } from "@/lib/dashboard-variables";
import { logAiError } from "@/lib/logger";
import type { DashboardVariable } from "@/lib/types";

// Dashboard-plan only (see agent.ts's runDashboardPlanningAgent): a single
// chart/query plan already gets its SQL retried against real execution
// errors by the route once submitted (see chart/route.ts's runChart) — a
// dashboard has no such retry per panel, so this lets the model catch a
// broken panel query itself before submit_dashboard_plan, instead of it
// only surfacing once someone opens the finished dashboard.
//
// Substitutes ${var} tokens the same way the real dashboard does
// (substituteVariables) before running — a non-multi variable substitutes
// bare (the panel SQL must quote it itself, e.g. '${var}'), a multi one
// substitutes as an already-quoted comma list for IN(${var}) with no
// surrounding quotes. Getting that mismatched is a real, easy-to-miss bug
// class this tool exists to catch.
const validatePanelVariableSchema = z.object({
  name: z.string(),
  value: z.string(),
  multi: z.boolean().optional(),
  values: z.array(z.string()).optional(),
});

function toRuntimeVariable(v: z.infer<typeof validatePanelVariableSchema>): DashboardVariable {
  if (v.multi) {
    return {
      name: v.name,
      label: v.name,
      type: "select",
      source: { kind: "static", options: [] },
      value: v.values?.[0] ?? v.value,
      multi: true,
      values: v.values ?? [v.value],
    };
  }
  return { name: v.name, label: v.name, type: "text", value: v.value };
}

export function createValidatePanelTool(actor: string) {
  return tool({
    description:
      "Run a panel's SQL for real (read-only, row-capped), with its ${var} tokens substituted the same way the dashboard does, to confirm it executes before submitting the dashboard plan. Returns valid: true/false — check error when false and fix the panel before retrying.",
    inputSchema: querySpecSchema.extend({ variables: z.array(validatePanelVariableSchema) }),
    execute: async ({ target, connections, sql, dialect, variables }, { abortSignal: signal }) => {
      assert(signal, "validate_panel executed without an abortSignal");
      const substituted = substituteVariables(sql, variables.map(toRuntimeVariable));
      try {
        await runGuardedQuery({ target, connections, sql: substituted, dialect }, { actor, signal });
        return { valid: true };
      } catch (e) {
        logAiError(e);
        return { valid: false, error: e instanceof Error ? e.message : String(e) };
      }
    },
  });
}

export function validatePanelLabel(input: any): string {
  return `Validating panel query against ${(input.connections ?? []).join(", ")}`;
}

export function validatePanelSummary(output: unknown): string {
  const o = output as { valid?: boolean } | undefined;
  return o?.valid ? "valid" : "invalid";
}
