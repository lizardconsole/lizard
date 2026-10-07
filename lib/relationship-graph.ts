import type { ColumnInfo, SchemaDetail } from "@/lib/types";
import { vfkMatchesSource, resolveToSchema } from "@/lib/introspect/virtual-fk";

interface ColumnPairs {
  from: string[];
  to: string[];
}

export interface GraphNode {
  id: string;
  table: string;
  schema: string;
  external: boolean;
  rowEstimate?: number;
  kind?: "table" | "view";
  columns?: ColumnInfo[];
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

function nodeId(schema: string, table: string): string {
  return `${schema}.${table}`;
}

function externalNodeId(connection: string, schema: string, table: string): string {
  return `external:${connection}/${schema}/${table}`;
}

export function buildSchemaGraph(connectionId: string, schema: string, detail: SchemaDetail): RelationshipGraph {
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

  for (const table of detail.tables) {
    const sourceId = nodeId(schema, table.name);

    for (const fk of table.foreignKeys) {
      const external = fk.referencedSchema !== schema;
      const targetId = external
        ? externalNodeId(connectionId, fk.referencedSchema, fk.referencedTable)
        : nodeId(schema, fk.referencedTable);
      if (external && !nodes.has(targetId)) {
        nodes.set(targetId, { id: targetId, table: fk.referencedTable, schema: fk.referencedSchema, external: true });
      }
      const id = `real:${table.name}:${fk.constraintName}`;
      edges.set(id, {
        id,
        source: sourceId,
        target: targetId,
        kind: "real",
        selfRef: sourceId === targetId,
        columns: { from: fk.columns, to: fk.referencedColumns },
      });
    }

    for (const v of detail.virtualFks) {
      if (!vfkMatchesSource(v, connectionId, schema, table.name)) continue;
      const toSchema = resolveToSchema(v, schema);
      const external = v.toConnection !== connectionId || toSchema !== schema;
      const targetId = external ? externalNodeId(v.toConnection, toSchema, v.toTable) : nodeId(schema, v.toTable);
      if (external && !nodes.has(targetId)) {
        nodes.set(targetId, { id: targetId, table: v.toTable, schema: toSchema, external: true });
      }
      edges.set(v.id, {
        id: v.id,
        source: sourceId,
        target: targetId,
        kind: "virtual",
        selfRef: sourceId === targetId,
        label: v.label,
        columns: { from: v.pairs.map((p) => p.from), to: v.pairs.map((p) => p.to) },
      });
    }
  }

  return { nodes: [...nodes.values()], edges: [...edges.values()] };
}

export function buildNeighborGraph(connectionId: string, schema: string, detail: SchemaDetail, tableName: string): RelationshipGraph {
  const full = buildSchemaGraph(connectionId, schema, detail);
  const focusId = nodeId(schema, tableName);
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
