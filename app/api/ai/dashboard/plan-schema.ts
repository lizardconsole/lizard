import { z } from "zod";
import { querySourceFieldsSchema } from "@/lib/schemas/dashboard";
import { chartPlanSchema } from "../chart-plan";
import { datetimePlanSchema, envelopeDatetimeSchema, normalizeDefaultRange } from "./datetime-default";
import type { DatetimeRange } from "@/lib/date-presets";

const RESERVED_VARIABLE_NAMES = new Set(["datetime", "q"]);

const aiQuerySourceSchema = z.object({
  ...querySourceFieldsSchema,
  valueField: z.string().optional(),
  labelField: z.string().optional(),
});

export type AiQuerySource = z.infer<typeof aiQuerySourceSchema>;

const variableName = z
  .string()
  .regex(/^\w+$/, "Name must be letters, numbers, or underscore")
  .refine((name) => !RESERVED_VARIABLE_NAMES.has(name), {
    message: `Reserved name — ${[...RESERVED_VARIABLE_NAMES].join(", ")} are the built-in date-range and autocomplete-search tokens.`,
  });

export const dashboardPanelPlanSchema = chartPlanSchema.extend({
  w: z.number().int().min(2).max(12),
  h: z.number().int().min(3).max(16),
});

export const dashboardVariablePlanSchema = z
  .object({
    name: variableName,
    label: z.string(),
    type: z.enum(["text", "select", "autocomplete"]),
    value: z.string(),
    multi: z.boolean().optional(),
    source: aiQuerySourceSchema.optional(),
    staticOptions: z.array(z.object({ label: z.string(), value: z.string() })).default([]),
  })
  .refine(
    (v) => {
      if (v.type === "select") {
        const hasStatic = v.staticOptions.length > 0;
        if (Boolean(v.source) === hasStatic) return false;
        return true;
      }
      if (v.type === "autocomplete") return Boolean(v.source);
      return true;
    },
    {
      message:
        "select needs exactly one of source/staticOptions (staticOptions non-empty); autocomplete requires source.",
      path: ["source"],
    },
  );

export const dashboardPlanSchema = z.object({
  name: z.string(),
  panels: z.array(dashboardPanelPlanSchema).min(1),
  variables: z.array(dashboardVariablePlanSchema),
});

export const datedDashboardPlanSchema = dashboardPlanSchema.extend({
  datetime: datetimePlanSchema,
});

export type DashboardPanelPlan = z.infer<typeof dashboardPanelPlanSchema>;
export type DashboardVariablePlan = z.infer<typeof dashboardVariablePlanSchema>;

const envelopeSchema = z.object({
  name: z.string().min(1).catch("Untitled dashboard"),
  panels: z.array(z.unknown()).catch([]),
  variables: z.array(z.unknown()).catch([]),
  datetime: envelopeDatetimeSchema,
});

export interface ResolvedDashboardPlan {
  name: string;
  panels: DashboardPanelPlan[];
  variables: DashboardVariablePlan[];
  datetimeDefault: DatetimeRange | null;
}

export interface ParsedDashboardPlan {
  plan: ResolvedDashboardPlan;
  warnings: string[];
}

function issues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
}

function titleOf(candidate: unknown, fallback: string): string {
  const title = (candidate as { title?: unknown; name?: unknown } | null)?.title;
  const name = (candidate as { title?: unknown; name?: unknown } | null)?.name;
  if (typeof title === "string" && title) return title;
  if (typeof name === "string" && name) return name;
  return fallback;
}

export function parseDashboardPlan(raw: unknown): ParsedDashboardPlan {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("AI returned a dashboard plan that wasn't an object.");
  }
  const envelope = envelopeSchema.parse(raw);
  const warnings: string[] = [];

  const panels: DashboardPanelPlan[] = [];
  envelope.panels.forEach((candidate, i) => {
    const parsed = dashboardPanelPlanSchema.safeParse(candidate);
    if (parsed.success) panels.push(parsed.data);
    else warnings.push(`Dropped panel "${titleOf(candidate, `#${i + 1}`)}" — ${issues(parsed.error)}`);
  });

  if (panels.length === 0) {
    throw new Error(
      warnings.length
        ? `AI returned no usable panels. ${warnings.join(" ")}`
        : "AI returned a dashboard plan with no panels — try a more specific prompt.",
    );
  }

  const variables: DashboardVariablePlan[] = [];
  const seenNames = new Set<string>();
  envelope.variables.forEach((candidate, i) => {
    const parsed = dashboardVariablePlanSchema.safeParse(candidate);
    if (!parsed.success) {
      warnings.push(`Dropped variable "${titleOf(candidate, `#${i + 1}`)}" — ${issues(parsed.error)}`);
      return;
    }
    if (seenNames.has(parsed.data.name)) {
      warnings.push(`Dropped duplicate variable "${parsed.data.name}" — only the first definition is used.`);
      return;
    }
    seenNames.add(parsed.data.name);
    variables.push(parsed.data);
  });

  return {
    plan: {
      name: envelope.name,
      panels,
      variables,
      datetimeDefault: normalizeDefaultRange(envelope.datetime),
    },
    warnings,
  };
}
