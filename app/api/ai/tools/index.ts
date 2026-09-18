import type { Catalog } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import {
  createSearchTableOrColumnTool,
  searchTableOrColumnLabel,
  searchTableOrColumnSummary,
} from "./search-table-or-column";
import {
  createDescribeTableTool,
  describeTableLabel,
  describeTableSummary,
  type OverviewCovers,
} from "./describe-table";
import { createGetRelationsTool, getRelationsLabel, getRelationsSummary } from "./get-relations";
import { createTestRelationTool, testRelationLabel, testRelationSummary } from "./test-relation";
import { createPreviewDataTool, previewDataLabel, previewDataSummary } from "./preview-data";

export function createExplorationTools(
  catalog: Catalog | OnDemandCatalog,
  scope?: string[],
  autoDetectRelations = false,
  overviewCovers?: OverviewCovers,
) {
  const tools: Record<string, any> = {
    search_table_or_column: createSearchTableOrColumnTool(catalog, scope),
    describe_table: createDescribeTableTool(catalog, overviewCovers),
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
    case "search_table_or_column":
      return searchTableOrColumnLabel(input);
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
    case "search_table_or_column":
      return searchTableOrColumnSummary(output);
    case "describe_table":
      return describeTableSummary(output);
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
