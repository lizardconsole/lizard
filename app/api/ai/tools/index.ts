import type { Catalog } from "@/lib/types";
import type { OnDemandCatalog } from "@/lib/introspect/scope-expansion";
import { createSearchSchemaTool, searchSchemaLabel, searchSchemaSummary } from "./search-schema";
import { createDescribeTableTool, describeTableLabel, describeTableSummary } from "./describe-table";
import { createGetRelationsTool, getRelationsLabel, getRelationsSummary } from "./get-relations";
import { createTestRelationTool, testRelationLabel, testRelationSummary } from "./test-relation";
import { createPreviewDataTool, previewDataLabel, previewDataSummary } from "./preview-data";

export function createExplorationTools(
  catalog: Catalog | OnDemandCatalog,
  scope?: string[],
  autoDetectRelations = false,
) {
  const rawCatalog = "catalog" in catalog ? catalog.catalog : catalog;
  const tools: Record<string, any> = {
    search_schema: createSearchSchemaTool(rawCatalog, scope),
    describe_table: createDescribeTableTool(catalog),
    get_relations: createGetRelationsTool(rawCatalog),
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
