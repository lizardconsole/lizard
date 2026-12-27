import type { ChartView, QueryResult } from "@/lib/types";
import { aggregateEdges, type AggregatedEdge } from "@/lib/charts/edges";

export interface SankeyLink {
  source: string;
  target: string;
  value: number;
}

export interface SankeyNode {
  name: string;
  value: number;
  isSink: boolean;
}

export interface SankeyData {
  nodes: SankeyNode[];
  links: SankeyLink[];
  total: number;
  dropped: number;
}

function reaches(adjacency: Map<string, Set<string>>, from: string, to: string): boolean {
  const seen = new Set<string>();
  const stack = [from];
  while (stack.length) {
    const node = stack.pop()!;
    if (node === to) return true;
    if (seen.has(node)) continue;
    seen.add(node);
    stack.push(...(adjacency.get(node) ?? []));
  }
  return false;
}

function edgeTotal(edge: AggregatedEdge, summed: boolean): number {
  if (!summed) return edge.rows;
  return edge.values.reduce<number>((sum, v) => sum + Math.max(0, Number(v) || 0), 0);
}

function totalsBy(links: SankeyLink[], end: "source" | "target"): Map<string, number> {
  const totals = new Map<string, number>();
  for (const link of links) totals.set(link[end], (totals.get(link[end]) ?? 0) + link.value);
  return totals;
}

export function sankeyData(view: ChartView, result: QueryResult): SankeyData {
  const { edges, selfLoops } = aggregateEdges(result.rows, {
    source: view.xField ?? "",
    target: view.seriesField ?? "",
    value: view.yFields[0],
  });
  const summed = !!view.yFields[0];
  const adjacency = new Map<string, Set<string>>();
  const links: SankeyLink[] = [];
  let dropped = selfLoops;
  const largestFirst = edges.map((edge) => ({ ...edge, value: edgeTotal(edge, summed) })).sort((a, b) => b.value - a.value);
  for (const edge of largestFirst) {
    if (reaches(adjacency, edge.target, edge.source)) {
      dropped += edge.rows;
      continue;
    }
    const targets = adjacency.get(edge.source) ?? new Set<string>();
    targets.add(edge.target);
    adjacency.set(edge.source, targets);
    links.push({ source: edge.source, target: edge.target, value: edge.value });
  }

  const outgoing = totalsBy(links, "source");
  const incoming = totalsBy(links, "target");
  const names = new Set([...outgoing.keys(), ...incoming.keys()]);
  const nodes = [...names].map((name): SankeyNode => {
    const value = Math.max(outgoing.get(name) ?? 0, incoming.get(name) ?? 0);
    return { name, value, isSink: !outgoing.has(name) };
  });
  const total = nodes.reduce((sum, { name, value }) => sum + value - (incoming.get(name) ?? 0), 0);
  return { nodes, links, total, dropped };
}
