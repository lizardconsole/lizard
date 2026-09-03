// Request validation for a dashboard, alongside lib/schemas/block-spec.ts and
// for the same reason: the dashboard PATCH body had grown to most of its
// route file — a three-arm variable union, a nested select-source union, and
// the options blob — which buried the auth and store calls that route is
// actually about.
import { z } from "zod";
import { DATETIME_UNITS } from "@/lib/date-presets";

export const datetimeRangeSchema = z.object({
  value: z.number().nullable(),
  unit: z.enum(DATETIME_UNITS),
});

// The token a variable is substituted by (${name}), so it has to stay
// identifier-shaped — substituteVariables matches it with this same \w+.
const variableName = z.string().regex(/^\w+$/, "Name must be letters, numbers, or underscore");

// Mirrors QuerySourceFields — shared by a select's query source and an
// autocomplete variable's own SQL, and (exported) by the AI dashboard-plan
// schema's variable proposals (app/api/ai/index.ts).
export const querySourceFieldsSchema = {
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  valueField: z.string().nullable(),
  labelField: z.string().nullable(),
};

// Where a select variable's options come from: typed out by hand, or fetched
// live by running a query. Mirrors SelectSource.
const selectSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("static"),
    options: z.array(z.object({ label: z.string(), value: z.string() })),
  }),
  z.object({
    kind: z.literal("query"),
    ...querySourceFieldsSchema,
  }),
]);

/** Discriminated on `type`, mirroring DashboardVariable. */
export const dashboardVariableSchema = z.discriminatedUnion("type", [
  z.object({
    name: variableName,
    label: z.string(),
    type: z.literal("text"),
    value: z.string(),
  }),
  z.object({
    name: variableName,
    label: z.string(),
    type: z.literal("select"),
    source: selectSourceSchema,
    value: z.string(),
    multi: z.boolean().optional(),
    includeAll: z.boolean().optional(),
    allowEmpty: z.boolean().optional(),
    values: z.array(z.string()).optional(),
  }),
  z.object({
    name: variableName,
    label: z.string(),
    type: z.literal("daterange"),
    from: z.string(),
    to: z.string(),
    includeTime: z.boolean(),
  }),
  z.object({
    name: variableName,
    label: z.string(),
    type: z.literal("autocomplete"),
    ...querySourceFieldsSchema,
    value: z.string(),
    allowEmpty: z.boolean().optional(),
    limit: z.number().int().min(1).max(200).optional(),
    descriptionField: z.string().nullable().optional(),
  }),
]);

/** A collapsible section header on the grid — mirrors DashboardRow. */
export const dashboardRowSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  y: z.number().int().min(0),
  collapsed: z.boolean(),
  panelIds: z.array(z.string()),
});

/**
 * Mirrors DashboardOptions, and is every-field-optional for the same reason
 * that type is: updateDashboard merges this over the stored blob, so a caller
 * toggling one setting doesn't have to send back the others to avoid wiping
 * them.
 */
export const dashboardOptionsSchema = z.object({
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  layout: z.enum(["grid", "solo"]).optional(),
  rows: z.array(dashboardRowSchema).optional(),
});

/** PATCH /api/dashboards/[id] — every field optional, absent means untouched. */
export const dashboardPatchSchema = z.object({
  name: z.string().min(1).optional(),
  refreshSeconds: z.number().nullable().optional(),
  variables: z.array(dashboardVariableSchema).optional(),
  shared: z.boolean().optional(),
  tags: z.array(z.string()).optional(),
  teamIds: z.array(z.string()).optional(),
  options: dashboardOptionsSchema.optional(),
});
