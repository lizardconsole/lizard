"use client";

import { useRouter } from "next/navigation";
import { RelationshipDiagram } from "@/components/browse/relationship-diagram";
import { buildNeighborGraph, type GraphNode } from "@/lib/relationship-graph";
import { schemaHref } from "@/components/browse/use-schema-param";
import { useSchemaTab } from "../use-schema-tab";

export default function GraphTab() {
  const { meta, schemaMeta, connection } = useSchemaTab();
  const router = useRouter();
  if (!meta || !schemaMeta) return null;

  const focusId = `${meta.resolvedSchema}.${meta.table.name}`;
  const graph = buildNeighborGraph(meta.connectionId, meta.resolvedSchema, schemaMeta, meta.table.name);

  // Clicking the centered table is a no-op (already here); a neighbor
  // re-centers on that table's own graph, so you walk the schema one hop at a
  // time instead of parsing a whole schema graph at once.
  function onNodeClick(node: GraphNode) {
    if (node.id === focusId) return;
    router.push(schemaHref({ connection, schema: node.schema, table: node.table, tab: "graph" }));
  }

  return (
    <div className="rounded-lg border" style={{ borderColor: "var(--border)" }}>
      <RelationshipDiagram graph={graph} focusId={focusId} height={760} onNodeClick={onNodeClick} />
    </div>
  );
}
