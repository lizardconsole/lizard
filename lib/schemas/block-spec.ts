import { z } from "zod";
import { CHART_TYPES, type ChartType } from "@/lib/types";
import { optional } from "@/lib/zod";
import { queryDialectSchema } from "./dashboard";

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
  connections: z.array(z.string()).min(1),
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
]);

export const blockSpecSchema = z.object({
  title: z.string(),
  query: querySpecSchema,
  view: blockViewSchema,
  linkTo: optional(linkTargetSchema),
  cacheSeconds: optional(z.number().min(0).max(3600)),
});
