import type { CatalogColumn, RelationEnd, CatalogResponse } from "@/lib/types";
import { qualifiedName } from "@/lib/utils";

interface ColumnPairs {
  from: string[];
  to: string[];
}

export interface GraphNode {
  id: string;
  table: string;
  schema: string | null;
  external: boolean;
  rowEstimate?: number;
  kind?: "table" | "view";
  columns?: CatalogColumn[];
  primaryKey?: string[];
}

export interface GraphEdge {
  id: string;
  source: string;
  target: string;
  kind: "real" | "virtual";
  selfRef: boolean;
  label?: string | null;
  columns: ColumnPairs;
}

export interface RelationshipGraph {
  nodes: GraphNode[];
  edges: GraphEdge[];
}

function nodeId(schema: string | null, table: string): string {
  return qualifiedName(schema, table);
}

function externalNodeId(connection: string, schema: string | null, table: string): string {
  return `external:${[connection, schema, table].filter(Boolean).join("/")}`;
}

export function buildSchemaGraph(connectionId: string, detail: CatalogResponse): RelationshipGraph {
  const { schema } = detail;
  const nodes = new Map<string, GraphNode>();
  const edges = new Map<string, GraphEdge>();

  for (const table of detail.tables) {
    nodes.set(nodeId(schema, table.name), {
      id: nodeId(schema, table.name),
      table: table.name,
      schema,
      external: false,
      rowEstimate: table.rowEstimate,
      kind: table.kind,
      columns: table.columns,
      primaryKey: table.primaryKey,
    });
  }

  function endNode(end: RelationEnd): string {
    const local = end.connectionId === connectionId && end.schema === schema;
    const id = local ? nodeId(schema, end.table) : externalNodeId(end.connectionId, end.schema, end.table);
    if (!nodes.has(id)) nodes.set(id, { id, table: end.table, schema: end.schema, external: !local });
    return id;
  }

  for (const r of detail.relations) {
    const source = endNode(r.from);
    const target = endNode(r.to);
    edges.set(r.id, {
      id: r.id,
      source,
      target,
      kind: r.virtualId ? "virtual" : "real",
      selfRef: source === target,
      label: r.virtualId ? r.name : null,
      columns: { from: r.from.columns, to: r.to.columns },
    });
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export function buildNeighborGraph(connectionId: string, detail: CatalogResponse, tableName: string): RelationshipGraph {
  const full = buildSchemaGraph(connectionId, detail);
  const focusId = nodeId(detail.schema, tableName);
  const edges = full.edges.filter((e) => e.source === focusId || e.target === focusId);
  const nodeIds = new Set<string>([focusId]);
  for (const e of edges) {
    nodeIds.add(e.source);
    nodeIds.add(e.target);
  }
  return { nodes: full.nodes.filter((n) => nodeIds.has(n.id)), edges };
}

export function relevantColumnNames(nodeId: string, edges: GraphEdge[], primaryKey: string[]): Set<string> {
  const set = new Set(primaryKey);
  for (const e of edges) {
    if (e.source === nodeId) e.columns.from.forEach((c) => set.add(c));
    if (e.target === nodeId) e.columns.to.forEach((c) => set.add(c));
  }
  return set;
}
