"use client";

import { useRouter } from "next/navigation";
import { RelationshipDiagram } from "@/components/browse/relationship-diagram";
import { buildNeighborGraph, type GraphNode } from "@/lib/relationship-graph";
import { schemaHref } from "@/components/browse/hooks";
import { useSchemaTab } from "../hooks";
import { qualifiedName } from "@/lib/utils";

export default function GraphTab() {
  const { meta, schemaMeta, connection } = useSchemaTab();
  const router = useRouter();
  if (!meta || !schemaMeta) return null;

  const focusId = qualifiedName(meta.schema, meta.table.name);
  const graph = buildNeighborGraph(meta.connectionId, schemaMeta, meta.table.name);

  function onNodeClick(node: GraphNode) {
    if (node.id === focusId) return;
    router.push(schemaHref({ connection, schema: node.schema, table: node.table, tab: "graph" }));
  }

  return (
    <div className="rounded-lg border border-border">
      <RelationshipDiagram graph={graph} focusId={focusId} height={760} onNodeClick={onNodeClick} />
    </div>
  );
}
