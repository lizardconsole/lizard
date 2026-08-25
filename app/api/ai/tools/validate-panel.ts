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

const validatePanelInputSchema = querySpecSchema.extend({ variables: z.array(validatePanelVariableSchema) });
type ValidatePanelInput = z.infer<typeof validatePanelInputSchema>;

export function createValidatePanelTool(actor: string) {
  return tool({
    description:
      "Runs a panel's SQL for real (read-only), with ${var} tokens substituted as the dashboard would, to confirm it executes. Returns {valid, error?}.",
    inputSchema: validatePanelInputSchema,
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

const LABEL_SQL_CHARS = 100;

// Shows the SQL, not just which connections — a trace of "validating panel
// query" over and over gives no way to tell which panel it's stuck on when
// the exploration budget runs out; the query itself does.
export function validatePanelLabel(input: ValidatePanelInput): string {
  const sql = input.sql.replace(/\s+/g, " ").trim();
  const snippet = sql.length > LABEL_SQL_CHARS ? `${sql.slice(0, LABEL_SQL_CHARS)}…` : sql;
  return `Validating: ${snippet}`;
}

export function validatePanelSummary(output: unknown): string {
  const o = output as { valid?: boolean } | undefined;
  return o?.valid ? "valid" : "invalid";
}
