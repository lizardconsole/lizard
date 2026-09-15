import { z } from "zod";
import { CHART_TYPE_HINTS, type BlockSpec, type BlockView, type ChartTypeHint } from "@/lib/types";

export const chartPlanSchema = z.object({
  title: z.string(),
  chartType: z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  xField: z.string().optional(),
  yFields: z.array(z.string()),
  seriesField: z.string().optional(),
});

export type ChartPlan = z.infer<typeof chartPlanSchema>;

export function toBlockSpec(plan: ChartPlan): BlockSpec {
  const view: BlockView =
    plan.chartType === "table"
      ? { kind: "table", columns: null }
      : {
          kind: "chart",
          chartType: plan.chartType,
          xField: plan.xField,
          yFields: plan.yFields,
          seriesField: plan.seriesField,
          thresholds: null,
        };
  return {
    title: plan.title,
    query: {
      target: plan.target,
      connections: plan.connections,
      sql: plan.sql,
      dialect: plan.dialect,
    },
    view,
    linkTo: null,
    cacheSeconds: null,
  };
}
