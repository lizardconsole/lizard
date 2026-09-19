import { z } from "zod";
import { CHART_TYPE_HINTS, type ChartTypeHint } from "@/lib/types/ai";

export const aiQueryPlanSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  explanation: z.string(),
  tablesUsed: z.array(z.string()).catch([]).default([]),
  filtersApplied: z.array(z.string()).catch([]).default([]),
  assumptions: z.array(z.string()).catch([]).default([]),
  chartTypeHints: z
    .array(z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]))
    .catch([]),
  xField: z.string().optional(),
  yFields: z.array(z.string()).catch([]),
  seriesField: z.string().optional(),
});

export type AiQueryPlan = z.infer<typeof aiQueryPlanSchema>;
