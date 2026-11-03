import { z } from "zod";

const filterOpSchema = z.enum([
  "eq",
  "neq",
  "gt",
  "gte",
  "lt",
  "lte",
  "contains",
  "ncontains",
  "startswith",
  "endswith",
  "between",
  "in",
  "empty",
  "nempty",
  "null",
  "notnull",
  "regex",
  "arraycontains",
  "arrayoverlap",
  "jsonbcontains",
]);

export const filterConditionSchema = z.object({
  column: z.string().min(1),
  op: filterOpSchema,
  value: z.union([z.string(), z.boolean(), z.number()]).optional(),
  value2: z.union([z.string(), z.number()]).optional(),
  values: z.array(z.string()).optional(),
});

export const filterSetSchema = z.object({
  combinator: z.enum(["and", "or"]),
  conditions: z.array(filterConditionSchema).max(50),
});

export const viewSortSchema = z.object({
  column: z.string().min(1),
  dir: z.enum(["asc", "desc"]),
});

export const viewQueryStateSchema = z.object({
  filters: filterSetSchema,
  search: z.string().max(500),
  sort: viewSortSchema.nullable(),
});

export const resultColumnSchema = z.object({
  name: z.string().min(1),
  type: z.string(),
});
