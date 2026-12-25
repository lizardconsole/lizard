"use client";

import "@xyflow/react/dist/style.css";
import { useMemo } from "react";
import { ReactFlow, ReactFlowProvider, Background, Controls, MarkerType, Position, type Edge, type Node } from "@xyflow/react";
import type { FlowView, QueryResult } from "@/lib/types";
import { aggregateEdges } from "@/lib/charts/edges";
import { layoutGraph } from "@/lib/relationship-layout";

const NODE_WIDTH = 168;
const NODE_HEIGHT = 40;

function edgeLabel(labels: unknown[]): string | undefined {
  const present = labels.filter((l) => l !== null && l !== undefined && l !== "");
  if (present.length === 0) return undefined;
  const numbers = present.map(Number);
  if (numbers.every(Number.isFinite)) return numbers.reduce((sum, n) => sum + n, 0).toLocaleString();
  return [...new Set(present.map(String))].join(", ");
}

export interface FlowResultViewProps {
  view: FlowView;
  result: QueryResult;
  height?: number | string;
  onNodeClick?(field: string, value: string): void;
}

export function FlowResultView({ view, result, height = "100%", onNodeClick }: FlowResultViewProps) {
  const graph = useMemo(
    () => aggregateEdges(result.rows, { source: view.sourceField, target: view.targetField, value: view.labelField }),
    [view.sourceField, view.targetField, view.labelField, result],
  );
  const sources = useMemo(() => new Set(graph.edges.map((e) => e.source)), [graph]);

  const nodes = useMemo<Node[]>(() => {
    const positions = layoutGraph(graph.nodes, graph.edges, {
      nodeWidth: NODE_WIDTH,
      nodeHeight: () => NODE_HEIGHT,
      direction: view.direction,
      nodesep: 32,
      ranksep: 80,
    });
    const horizontal = view.direction === "LR";
    return graph.nodes.map((name) => {
      const terminal = !sources.has(name);
      return {
        id: name,
        position: positions.get(name) ?? { x: 0, y: 0 },
        data: { label: name },
        sourcePosition: horizontal ? Position.Right : Position.Bottom,
        targetPosition: horizontal ? Position.Left : Position.Top,
        style: {
          width: NODE_WIDTH,
          height: NODE_HEIGHT,
          fontSize: 12,
          borderRadius: 8,
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: terminal ? "var(--muted)" : "var(--card)",
          color: "var(--foreground)",
          border: `1px solid ${terminal ? "var(--border)" : "var(--primary)"}`,
        },
      } satisfies Node;
    });
  }, [graph, sources, view.direction]);

  const edges = useMemo<Edge[]>(
    () =>
      graph.edges.map((edge, index) => {
        const label = edgeLabel(edge.values);
        const flowEdge: Edge = {
          id: `edge-${index}`,
          source: edge.source,
          target: edge.target,
          markerEnd: { type: MarkerType.ArrowClosed, color: "var(--muted-foreground)" },
          style: { stroke: "var(--muted-foreground)", strokeWidth: 1.5 },
          labelStyle: { fill: "var(--foreground)", fontSize: 11 },
          labelBgStyle: { fill: "var(--card)" },
        };
        if (label) flowEdge.label = label;
        return flowEdge;
      }),
    [graph],
  );

  const layoutKey = useMemo(() => [view.direction, ...graph.nodes].join("|"), [graph, view.direction]);

  if (!result.columns.some((c) => c.name === view.sourceField) || !result.columns.some((c) => c.name === view.targetField)) {
    return <p className="text-[12.5px] py-6 text-center text-muted-foreground-faint">Source or target column isn’t in this result.</p>;
  }

  function handleNodeClick(_: unknown, node: Node) {
    onNodeClick?.(sources.has(node.id) ? view.sourceField : view.targetField, node.id);
  }

  return (
    <div style={{ height }}>
      <ReactFlowProvider key={layoutKey}>
        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodeClick={handleNodeClick}
          nodesConnectable={false}
          nodesDraggable={false}
          zoomOnScroll={false}
          preventScrolling={false}
          fitView
          fitViewOptions={{ padding: 0.2 }}
          proOptions={{ hideAttribution: true }}
        >
          <Background gap={16} />
          <Controls showInteractive={false} />
        </ReactFlow>
      </ReactFlowProvider>
    </div>
  );
}
