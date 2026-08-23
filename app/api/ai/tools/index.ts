// The planning agent's exploration tools — one file per tool in this
// directory, assembled here into the tool set generateText receives (see
// lib/ai/agent.ts), plus the label/summary dispatch that turns a tool
// call/result into a human-readable progress line for the client.
//
// The terminal "submit the plan" tool isn't here — it's caller-specific
// (planQuery vs planChart use different schemas) and stays in agent.ts.
import type { Catalog } from "@/lib/types";
import { createSearchSchemaTool, searchSchemaLabel, searchSchemaSummary } from "./search-schema";
import { createDescribeTableTool, describeTableLabel } from "./describe-table";
import { createGetRelationsTool, getRelationsLabel, getRelationsSummary } from "./get-relations";
import { createTestRelationTool, testRelationLabel, testRelationSummary } from "./test-relation";
import { createPreviewDataTool, previewDataLabel, previewDataSummary } from "./preview-data";

export function createExplorationTools(catalog: Catalog, scope?: string[], autoDetectRelations = false) {
  const tools: Record<string, any> = {
    search_schema: createSearchSchemaTool(catalog, scope),
    describe_table: createDescribeTableTool(catalog),
    get_relations: createGetRelationsTool(catalog),
    preview_data: createPreviewDataTool(catalog),
  };

  if (!autoDetectRelations) {
    return tools;
  }

  return {
    ...tools,
    test_relation: createTestRelationTool(catalog),
  };
}

export function explorationToolLabel(name: string, input: any): string {
  switch (name) {
    case "search_schema":
      return searchSchemaLabel(input);
    case "describe_table":
      return describeTableLabel(input);
    case "get_relations":
      return getRelationsLabel(input);
    case "test_relation":
      return testRelationLabel(input);
    case "preview_data":
      return previewDataLabel(input);
    default:
      return name;
  }
}

export function explorationToolSummary(name: string, output: unknown): string {
  switch (name) {
    case "search_schema":
      return searchSchemaSummary(output);
    case "get_relations":
      return getRelationsSummary(output);
    case "test_relation":
      return testRelationSummary(output);
    case "preview_data":
      return previewDataSummary(output);
    default:
      return "done";
  }
}


