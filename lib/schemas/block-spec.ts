// Request validation for a BlockSpec, shared by the two panel routes that
// accept one (create and update). Previously each declared its own copy, so
// a change to the spec shape had to be made twice and could silently drift.
import { z } from "zod";
import { CHART_TYPES, type ChartType } from "@/lib/types";

const CHART_TYPE_KEYS = Object.keys(CHART_TYPES) as [ChartType, ...ChartType[]];

const linkTargetSchema = z.object({
  connection: z.string(),
  schema: z.string().nullable().optional(),
  table: z.string(),
  keyField: z.string(),
  keyColumn: z.string(),
});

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

// Discriminated on `kind`, mirroring BlockView — zod rejects a chart body
// carrying table fields (and vice versa) instead of silently keeping them.
export const blockViewSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("chart"),
    chartType: z.enum(CHART_TYPE_KEYS),
    xField: z.string().nullable(),
    yFields: z.array(z.string()),
    seriesField: z.string().nullable(),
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
    // An arbitrary query result has no primary key, so the column that
    // identifies a row is stated rather than assumed.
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

export const blockSpecSchema = z.object({
  title: z.string(),
  query: querySpecSchema,
  view: blockViewSchema,
  linkTo: linkTargetSchema.nullable(),
  cacheSeconds: z.number().min(0).max(3600).nullable(),
});
