import { z } from "zod";
import { VIEW_HINTS, type BlockSpec, type BlockView, type PanelDraft, type ViewHint } from "@/lib/types";
import { queryDialectSchema } from "@/lib/schemas/dashboard";
import { connectionIds } from "@/lib/metadata/dashboard";
import { optional } from "@/lib/zod";

export const chartPlanSchema = z.object({
  title: z.string(),
  viewType: z
    .enum(VIEW_HINTS as unknown as readonly [ViewHint, ...ViewHint[]])
    .describe(
      "combo: first yField bars, rest lines. pivot: xField rows, seriesField columns, yFields[0] summed. flow and sankey: xField source, seriesField target, yFields[0] edge value. html: xField is the column holding HTML markup.",
    ),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: queryDialectSchema,
  xField: optional(z.string()),
  yFields: z.array(z.string()),
  seriesField: optional(z.string()),
  groupBy: optional(z.string()),
  titleField: optional(z.string()),
  imageField: optional(z.string()),
  fields: z.array(z.string()).catch([]),
});

export type ChartPlan = z.infer<typeof chartPlanSchema>;

export async function toPanelDraft(plan: ChartPlan): Promise<PanelDraft> {
  return { title: plan.title, connections: await connectionIds(plan.connections), spec: toBlockSpec(plan) };
}

function toBlockView(plan: ChartPlan): BlockView {
  switch (plan.viewType) {
    case "table":
      return { kind: "table" };
    case "kanban":
      return plan.groupBy ? { kind: "kanban", groupBy: plan.groupBy, titleField: plan.titleField } : { kind: "table" };
    case "gallery":
      return { kind: "gallery", titleField: plan.titleField, imageField: plan.imageField, fields: plan.fields };
    case "record":
      return { kind: "record", titleField: plan.titleField, imageField: plan.imageField };
    case "document":
      return { kind: "document" };
    case "flow":
      return plan.xField && plan.seriesField
        ? { kind: "flow", sourceField: plan.xField, targetField: plan.seriesField, labelField: plan.yFields[0], direction: "LR" }
        : { kind: "table" };
    case "html":
      return plan.xField ? { kind: "html", field: plan.xField } : { kind: "table" };
    case "pivot":
      return plan.xField
        ? { kind: "pivot", rowField: plan.xField, columnField: plan.seriesField, valueField: plan.yFields[0], aggregate: "sum" }
        : { kind: "table" };
    default:
      return {
        kind: "chart",
        chartType: plan.viewType,
        xField: plan.xField,
        yFields: plan.yFields,
        seriesField: plan.seriesField,
      };
  }
}

export function toBlockSpec(plan: ChartPlan): BlockSpec {
  return {
    query: {
      target: plan.target,
      sql: plan.sql,
      dialect: plan.dialect,
    },
    view: toBlockView(plan),
  };
}
