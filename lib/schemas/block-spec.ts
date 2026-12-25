import { z } from "zod";
import { CHART_TYPES, FLOW_DIRECTIONS, PIVOT_AGGREGATES, type ChartType } from "@/lib/types";
import { optional } from "@/lib/zod";
import { panelPositionSchema, queryDialectSchema } from "./dashboard";

const CHART_TYPE_KEYS = Object.keys(CHART_TYPES) as [ChartType, ...ChartType[]];

const linkTargetSchema = z.object({
  connection: z.string(),
  schema: optional(z.string()),
  table: z.string(),
  keyField: z.string(),
  keyColumn: z.string(),
});

const thresholdsSchema = z.object({
  warn: optional(z.number()),
  crit: optional(z.number()),
  highIsBad: z.boolean(),
});

export const querySpecSchema = z.object({
  target: z.enum(["single", "federated"]),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
});

export const blockViewSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chart"),
    chartType: z.enum(CHART_TYPE_KEYS),
    xField: optional(z.string()),
    yFields: z.array(z.string()),
    seriesField: optional(z.string()),
    thresholds: optional(thresholdsSchema),
  }),
  z.object({
    kind: z.literal("table"),
    columns: optional(z.array(z.string())),
  }),
  z.object({
    kind: z.literal("kanban"),
    groupBy: z.string(),
    titleField: optional(z.string()),
    keyField: optional(z.string()),
  }),
  z.object({
    kind: z.literal("gallery"),
    titleField: optional(z.string()),
    imageField: optional(z.string()),
    fields: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("record"),
    titleField: optional(z.string()),
    subtitleField: optional(z.string()),
    imageField: optional(z.string()),
  }),
  z.object({
    kind: z.literal("document"),
  }),
  z.object({
    kind: z.literal("pivot"),
    rowField: z.string().min(1),
    columnField: optional(z.string()),
    valueField: optional(z.string()),
    aggregate: z.enum(PIVOT_AGGREGATES),
  }),
  z.object({
    kind: z.literal("flow"),
    sourceField: z.string().min(1),
    targetField: z.string().min(1),
    labelField: optional(z.string()),
    direction: z.enum(FLOW_DIRECTIONS),
  }),
  z.object({
    kind: z.literal("html"),
    field: z.string().min(1),
  }),
]);

export const blockSpecSchema = z.object({
  query: querySpecSchema,
  view: blockViewSchema,
  linkTo: optional(linkTargetSchema),
  cacheSeconds: optional(z.number().min(0).max(3600)),
});

export const panelSchema = z
  .object({
    title: z.string(),
    connections: z.array(z.string()).min(1),
    spec: blockSpecSchema,
  })
  .and(panelPositionSchema);
