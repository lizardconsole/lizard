import { z } from "zod";
import { CHART_TYPE_HINTS, type BlockSpec, type BlockView, type ChartTypeHint, type PanelDraft } from "@/lib/types";
import { queryDialectSchema } from "@/lib/schemas/dashboard";
import { connectionIds } from "@/lib/metadata/dashboard";

export const chartPlanSchema = z.object({
  title: z.string(),
  chartType: z.enum(CHART_TYPE_HINTS as unknown as readonly [ChartTypeHint, ...ChartTypeHint[]]),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
  xField: z.string().optional(),
  yFields: z.array(z.string()),
  seriesField: z.string().optional(),
});

export type ChartPlan = z.infer<typeof chartPlanSchema>;

export async function toPanelDraft(plan: ChartPlan): Promise<PanelDraft> {
  return { title: plan.title, connections: await connectionIds(plan.connections), spec: toBlockSpec(plan) };
}

export function toBlockSpec(plan: ChartPlan): BlockSpec {
  const view: BlockView =
    plan.chartType === "table"
      ? { kind: "table" }
      : {
          kind: "chart",
          chartType: plan.chartType,
          xField: plan.xField,
          yFields: plan.yFields,
          seriesField: plan.seriesField,
        };
  return {
    query: {
      target: plan.target,
      sql: plan.sql,
      dialect: plan.dialect,
    },
    view,
  };
}
