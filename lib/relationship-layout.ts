import dagre from "@dagrejs/dagre";

export const NODE_WIDTH = 260;

export interface LayoutEdge {
  source: string;
  target: string;
}

export interface LayoutOptions {
  nodeWidth: number;
  nodeHeight(nodeId: string): number;
  direction: "LR" | "TB";
  nodesep: number;
  ranksep: number;
}

export function layoutGraph(nodeIds: string[], edges: LayoutEdge[], options: LayoutOptions): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({ rankdir: options.direction, nodesep: options.nodesep, ranksep: options.ranksep });
  g.setDefaultEdgeLabel(() => ({}));

  for (const id of nodeIds) {
    g.setNode(id, { width: options.nodeWidth, height: options.nodeHeight(id) });
  }
  for (const edge of edges) {
    if (edge.source === edge.target) continue;
    g.setEdge(edge.source, edge.target);
  }

  dagre.layout(g);

  const positions = new Map<string, { x: number; y: number }>();
  for (const id of nodeIds) {
    const { x, y } = g.node(id);
    positions.set(id, { x: x - options.nodeWidth / 2, y: y - options.nodeHeight(id) / 2 });
  }
  return positions;
}
