import { z } from "zod";
import { CHART_TYPES, type ChartType } from "@/lib/types";

const CHART_TYPE_KEYS = Object.keys(CHART_TYPES) as [ChartType, ...ChartType[]];

const linkTargetSchema = z.object({
  connection: z.string(),
  schema: z
    .string()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  table: z.string(),
  keyField: z.string(),
  keyColumn: z.string(),
});

const thresholdsSchema = z.object({
  warn: z
    .number()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  crit: z
    .number()
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  highIsBad: z.boolean(),
});

export const querySpecSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
});

export const blockViewSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chart"),
    chartType: z.enum(CHART_TYPE_KEYS),
    xField: z.string().optional(),
    yFields: z.array(z.string()),
    seriesField: z.string().optional(),
    thresholds: thresholdsSchema
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
  }),
  z.object({
    kind: z.literal("table"),
    columns: z
      .array(z.string())
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
  }),
  z.object({
    kind: z.literal("kanban"),
    groupBy: z.string(),
    titleField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    keyField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
  }),
  z.object({
    kind: z.literal("gallery"),
    titleField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    imageField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    fields: z.array(z.string()),
  }),
  z.object({
    kind: z.literal("record"),
    titleField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    subtitleField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
    imageField: z
      .string()
      .nullable()
      .optional()
      .transform((v) => v ?? undefined),
  }),
]);

export const blockSpecSchema = z.object({
  title: z.string(),
  query: querySpecSchema,
  view: blockViewSchema,
  linkTo: linkTargetSchema
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
  cacheSeconds: z
    .number()
    .min(0)
    .max(3600)
    .nullable()
    .optional()
    .transform((v) => v ?? undefined),
});
