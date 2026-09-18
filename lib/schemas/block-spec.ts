import { z } from "zod";
import { CHART_TYPES, type BlockView, type ChartLinkTarget, type ChartType } from "@/lib/types";

const CHART_TYPE_KEYS = Object.keys(CHART_TYPES) as [ChartType, ...ChartType[]];

const linkTargetSchema = z
  .object({
    connection: z.string(),
    schema: z.string().nullable().optional(),
    table: z.string(),
    keyField: z.string(),
    keyColumn: z.string(),
  })
  .transform((v): ChartLinkTarget => ({ ...v, schema: v.schema }));

const thresholdsSchema = z.object({
  warn: z.number().nullable(),
  crit: z.number().nullable(),
  highIsBad: z.boolean(),
});

export const querySpecSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
});

const rawBlockViewSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chart"),
    chartType: z.enum(CHART_TYPE_KEYS),
    xField: z.string().optional(),
    yFields: z.array(z.string()),
    seriesField: z.string().optional(),
    thresholds: thresholdsSchema.nullable(),
  }),
  z.object({
    kind: z.literal("table"),
    columns: z.array(z.string()).nullable(),
  }),
  z.object({
    kind: z.literal("kanban"),
    groupBy: z.string(),
    titleField: z.string().nullable(),
    keyField: z.string().nullable(),
  }),
  z.object({
    kind: z.literal("gallery"),
    titleField: z.string().nullable(),
    imageField: z.string().nullable(),
    fields: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("record"),
    titleField: z.string().nullable().optional(),
    subtitleField: z.string().nullable().optional(),
    imageField: z.string().nullable().optional(),
  }),
]);

export const blockViewSchema = rawBlockViewSchema.transform((v): BlockView => {
  if (v.kind === "chart") return { ...v, xField: v.xField, seriesField: v.seriesField };
  if (v.kind === "record") {
    return { ...v, titleField: v.titleField, subtitleField: v.subtitleField, imageField: v.imageField };
  }
  return v;
});

export const blockSpecSchema = z.object({
  title: z.string(),
  query: querySpecSchema,
  view: blockViewSchema,
  linkTo: linkTargetSchema.nullable(),
  cacheSeconds: z.number().min(0).max(3600).nullable(),
});
