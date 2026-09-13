import dagre from "@dagrejs/dagre";
import type { RelationshipGraph } from "@/lib/relationship-graph";

export const NODE_WIDTH = 260;

export function layoutGraph(
  graph: RelationshipGraph,
  nodeHeight: (nodeId: string) => number,
  direction: "LR" | "TB" = "LR",
): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: direction, nodesep: 40, ranksep: 100 });
  g.setDefaultEdgeLabel(() => ({}));

  for (const node of graph.nodes) {
    g.setNode(node.id, { width: NODE_WIDTH, height: nodeHeight(node.id) });
  }
  for (const edge of graph.edges) {
    if (edge.source === edge.target) continue;
    g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  const positions = new Map<string, { x: number; y: number }>();
  for (const node of graph.nodes) {
    const { x, y } = g.node(node.id);
    positions.set(node.id, { x: x - NODE_WIDTH / 2, y: y - nodeHeight(node.id) / 2 });
  }
  return positions;
}
