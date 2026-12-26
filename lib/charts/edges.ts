import { NUL } from "@/lib/utils";

const EMPTY_LABEL = "∅";

export interface EdgeFields {
  source: string;
  target: string;
  value?: string | undefined;
}

export interface AggregatedEdge {
  source: string;
  target: string;
  rows: number;
  values: unknown[];
}

export interface AggregatedEdges {
  nodes: string[];
  edges: AggregatedEdge[];
  selfLoops: number;
}

export function aggregateEdges(rows: Record<string, unknown>[], fields: EdgeFields): AggregatedEdges {
  const edges = new Map<string, AggregatedEdge>();
  const nodes = new Set<string>();
  let selfLoops = 0;
  for (const row of rows) {
    const source = String(row[fields.source] ?? EMPTY_LABEL);
    const target = String(row[fields.target] ?? EMPTY_LABEL);
    if (source === target) {
      selfLoops++;
      continue;
    }
    nodes.add(source);
    nodes.add(target);
    const key = `${source}${NUL}${target}`;
    const edge = edges.get(key) ?? { source, target, rows: 0, values: [] };
    edge.rows++;
    if (fields.value) edge.values.push(row[fields.value]);
    edges.set(key, edge);
  }
  return { nodes: [...nodes], edges: [...edges.values()], selfLoops };
}
