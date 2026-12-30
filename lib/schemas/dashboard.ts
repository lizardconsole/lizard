import { z } from "zod";
import { DATETIME_UNITS, isCalendarUnit, toTimeRange } from "@/lib/date";
import { identifier, optional } from "@/lib/zod";
import { variablesProblem } from "@/lib/dashboard-variables";
import { DASHBOARD_GRID_COLUMNS, MAX_PANEL_HEIGHT } from "@/lib/dashboard-layout";

const legacyDatetimeRangeSchema = z
  .object({ value: z.number().optional(), unit: z.enum(DATETIME_UNITS) })
  .refine(({ value, unit }) => isCalendarUnit(unit) || (value !== undefined && Number.isInteger(value) && value > 0), {
    message: "Rolling datetime range value must be a positive integer",
    path: ["value"],
  });

export const datetimeRangeSchema = z
  .union([z.object({ from: z.string().min(1), to: z.string().min(1) }), legacyDatetimeRangeSchema])
  .transform(toTimeRange);

export const variableNameSchema = identifier("Name must start with a letter, followed by letters, numbers, or underscore");

export const sqlDialectSchema = z.enum(["postgres", "mysql", "duckdb"]);
export const queryDialectSchema = z.enum([...sqlDialectSchema.options, "mongo"]);

export const querySourceFieldsSchema = {
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
  valueField: z.string().optional(),
  labelField: z.string().optional(),
};

export const querySourceSchema = z.object(querySourceFieldsSchema);

export type QuerySourceFields = z.infer<typeof querySourceSchema>;

const selectSourceSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("static"),
    options: z.array(z.object({ label: z.string(), value: z.string().min(1, "Every option needs a value") })),
  }),
  z.object({
    kind: z.literal("query"),
    ...querySourceFieldsSchema,
  }),
]);

const variableBaseFields = {
  name: variableNameSchema,
  label: z.string(),
};

export const variableValuesSchema = z
  .record(z.string(), z.union([z.string(), z.array(z.string()), z.object({ from: z.string(), to: z.string() })]))
  .default({});

export const dashboardVariableSchema = z.discriminatedUnion("type", [
  z.object({
    ...variableBaseFields,
    type: z.literal("text"),
    value: z.string(),
  }),
  z.object({
    ...variableBaseFields,
    type: z.literal("number"),
    value: z.string(),
  }),
  z.object({
    ...variableBaseFields,
    type: z.literal("select"),
    source: selectSourceSchema,
    value: z.string(),
  }),
  z.object({
    ...variableBaseFields,
    type: z.literal("multiselect"),
    source: selectSourceSchema,
    values: z.array(z.string()).default([]),
  }),
  z.object({
    ...variableBaseFields,
    type: z.enum(["date", "datetime"]),
    value: z.string(),
  }),
  z.object({
    ...variableBaseFields,
    type: z.enum(["daterange", "datetimerange"]),
    from: z.string(),
    to: z.string(),
  }),
  z.object({
    ...variableBaseFields,
    type: z.literal("autocomplete"),
    ...querySourceFieldsSchema,
    value: z.string(),
    limit: z.number().int().min(1).max(200).default(50),
    descriptionField: optional(z.string()),
  }),
]);

export const panelPositionSchema = z
  .object({
    x: z
      .number()
      .int()
      .min(0)
      .max(DASHBOARD_GRID_COLUMNS - 1),
    y: z.number().int().min(0).max(100_000),
    w: z.number().int().min(1).max(DASHBOARD_GRID_COLUMNS),
    h: z.number().int().min(1).max(MAX_PANEL_HEIGHT),
  })
  .refine((p) => p.x + p.w <= DASHBOARD_GRID_COLUMNS, { message: `A panel can't extend past column ${DASHBOARD_GRID_COLUMNS}` });

export const dashboardRowSchema = z.object({
  id: z.string().min(1),
  title: z.string(),
  y: z.number().int().min(0),
});

export const dashboardOptionsSchema = z.object({
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.nullable().optional(),
  rows: z.array(dashboardRowSchema).optional(),
});

export const dashboardVariablesSchema = z.array(dashboardVariableSchema).superRefine((variables, ctx) => {
  const problem = variablesProblem(variables);
  if (problem) ctx.addIssue({ code: "custom", message: problem });
});

export const newDashboardSchema = z.object({
  name: z.string().min(1),
  refreshSeconds: z.number().nullable().optional(),
  shared: z.boolean().optional(),
  teams: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  showDatetime: z.boolean().optional(),
  datetimeDefault: datetimeRangeSchema.optional(),
});

export type NewDashboard = z.infer<typeof newDashboardSchema>;

export const dashboardPatchSchema = z.object({
  name: z.string().min(1).optional(),
  refreshSeconds: z.number().nullable().optional(),
  variables: dashboardVariablesSchema.optional(),
  shared: z.boolean().optional(),
  teams: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  ownerId: z.string().min(1).optional(),
  options: dashboardOptionsSchema.optional(),
});

export type DashboardPatch = z.infer<typeof dashboardPatchSchema>;
