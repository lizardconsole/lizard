import { z } from "zod";
import { querySourceFieldsSchema, queryDialectSchema, variableNameSchema } from "@/lib/schemas/dashboard";
import { CHART_TYPE_HINTS, type ChartTypeHint } from "@/lib/types";
import { datetimePlanSchema, envelopeDatetimeSchema, normalizeDefaultRange } from "./datetime-default";
import type { DatetimeRange } from "@/lib/date-presets";
import { RESERVED_VARIABLE_NAMES } from "@/lib/dashboard-variables";

const querySourceSchema = z.object({ ...querySourceFieldsSchema, dialect: queryDialectSchema });

const variableName = variableNameSchema.refine((name) => !RESERVED_VARIABLE_NAMES.has(name), {
  message: `Reserved name — ${[...RESERVED_VARIABLE_NAMES].join(", ")} are the built-in date-range and autocomplete-search tokens.`,
});

export const panelBriefSchema = z.object({
  title: z.string().min(1),
  chartType: z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]),
  intent: z.string().min(1),
  tables: z.array(z.string()).catch([]),
  w: z.number().int().min(2).max(12),
  h: z.number().int().min(3).max(16),
});

const staticOptionSchema = z.object({ label: z.string(), value: z.string() });

export const dashboardVariablePlanSchema = z
  .object({
    name: variableName,
    label: z.string(),
    type: z.enum(["text", "select", "multiselect", "autocomplete"]),
    value: z.string(),
    source: querySourceSchema.optional(),
    staticOptions: z.array(staticOptionSchema).default([]),
  })
  .refine(
    (v) => {
      if (v.type === "select" || v.type === "multiselect") {
        const hasStatic = v.staticOptions.length > 0;
        if (Boolean(v.source) === hasStatic) return false;
        return true;
      }
      if (v.type === "autocomplete") return Boolean(v.source);
      return true;
    },
    {
      message: "select/multiselect need exactly one of source/staticOptions (staticOptions non-empty); autocomplete requires source.",
      path: ["source"],
    },
  );

export const dashboardOutlineSchema = z.object({
  name: z.string(),
  variables: z.array(dashboardVariablePlanSchema),
  panels: z.array(panelBriefSchema).min(1),
});

export const datedDashboardOutlineSchema = z.object({
  name: z.string(),
  datetime: datetimePlanSchema,
  variables: z.array(dashboardVariablePlanSchema),
  panels: z.array(panelBriefSchema).min(1),
});

export type PanelBriefPlan = z.infer<typeof panelBriefSchema>;
export type DashboardVariablePlan = z.infer<typeof dashboardVariablePlanSchema>;

const envelopeSchema = z.object({
  name: z.string().min(1).catch("Untitled dashboard"),
  panels: z.array(z.unknown()).catch([]),
  variables: z.array(z.unknown()).catch([]),
  datetime: envelopeDatetimeSchema,
});

export interface ResolvedDashboardOutline {
  name: string;
  panels: PanelBriefPlan[];
  variables: DashboardVariablePlan[];
  datetimeDefault: DatetimeRange | null;
}

export interface ParsedDashboardOutline {
  outline: ResolvedDashboardOutline;
  warnings: string[];
}

function issues(error: z.ZodError): string {
  return error.issues
    .slice(0, 3)
    .map((i) => (i.path.length ? `${i.path.join(".")}: ${i.message}` : i.message))
    .join("; ");
}

interface TitledCandidate {
  title?: unknown;
  name?: unknown;
}

function titleOf(candidate: unknown, fallback: string): string {
  const { title, name } = (candidate as TitledCandidate | null) ?? {};
  if (typeof title === "string" && title) return title;
  if (typeof name === "string" && name) return name;
  return fallback;
}

export interface ParsedVariables {
  variables: DashboardVariablePlan[];
  warnings: string[];
}

export function parseDashboardVariables(candidates: unknown[]): ParsedVariables {
  const variables: DashboardVariablePlan[] = [];
  const warnings: string[] = [];
  const seenNames = new Set<string>();
  candidates.forEach((candidate, i) => {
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
  return { variables, warnings };
}

export function parseDashboardOutline(raw: unknown): ParsedDashboardOutline {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("AI returned a dashboard outline that wasn't an object.");
  }
  const envelope = envelopeSchema.parse(raw);
  const warnings: string[] = [];

  const panels: PanelBriefPlan[] = [];
  envelope.panels.forEach((candidate, i) => {
    const parsed = panelBriefSchema.safeParse(candidate);
    if (parsed.success) panels.push(parsed.data);
    else warnings.push(`Dropped panel "${titleOf(candidate, `#${i + 1}`)}" — ${issues(parsed.error)}`);
  });

  if (panels.length === 0) {
    throw new Error(
      warnings.length
        ? `AI returned no usable panels. ${warnings.join(" ")}`
        : "AI returned a dashboard outline with no panels — try a more specific prompt.",
    );
  }

  const parsedVariables = parseDashboardVariables(envelope.variables);
  warnings.push(...parsedVariables.warnings);

  return {
    outline: {
      name: envelope.name,
      panels,
      variables: parsedVariables.variables,
      datetimeDefault: normalizeDefaultRange(envelope.datetime),
    },
    warnings,
  };
}
