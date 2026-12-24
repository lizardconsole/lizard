import dagre from "@dagrejs/dagre";

export interface DBMLField {
  name: string;
  type: string;
  pk: boolean;
  unique: boolean;
  notNull: boolean;
  default?: string | undefined;
  note?: string | undefined;
  isForeignKey?: boolean | undefined;
}

export interface DBMLIndex {
  name?: string | undefined;
  unique?: boolean | undefined;
  pk?: boolean | undefined;
  columns: string[];
}

export interface DBMLTable {
  id: string;
  name: string;
  schema: string;
  displaySchema: string | null;
  headerColor: string;
  note?: string | undefined;
  fields: DBMLField[];
  indexes: DBMLIndex[];
  connection?: string | undefined;
}

export interface DBMLRelationship {
  id: string;
  fromTable: string;
  fromSchema: string;
  fromColumns: string[];
  toTable: string;
  toSchema: string;
  toColumns: string[];
  fromCardinality: string;
  toCardinality: string;
  name?: string | undefined;
  kind: "real" | "virtual";
  label?: string | undefined;
}

export interface DBMLDiagramGraph {
  tables: DBMLTable[];
  relationships: DBMLRelationship[];
  stats: {
    tableCount: number;
    fieldCount: number;
    relationshipCount: number;
  };
}

const TABLE_PALETTES = [
  "#3b82f6",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#ec4899",
  "#06b6d4",
  "#6366f1",
  "#14b8a6",
  "#f97316",
  "#a855f7",
  "#84cc16",
  "#0ea5e9",
];

function stringHash(str: string): number {
  let hash = 0;
  for (let i = 0; i < str.length; i++) {
    hash = (hash << 5) - hash + str.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function getTableHeaderColor(schema: string, tableName: string): string {
  const index = stringHash(`${schema}.${tableName}`) % TABLE_PALETTES.length;
  return TABLE_PALETTES[index] ?? "#3b82f6";
}

export const DBML_NODE_WIDTH = 280;
export const DBML_HEADER_HEIGHT = 42;
export const DBML_FIELD_HEIGHT = 26;
export const DBML_INDEX_HEIGHT = 22;
export const DBML_FOOTER_HEIGHT = 24;

export function calculateTableHeight(table: DBMLTable, expanded = true): number {
  const visibleFields = expanded ? table.fields.length : Math.min(table.fields.length, 8);
  const baseHeight = DBML_HEADER_HEIGHT + visibleFields * DBML_FIELD_HEIGHT;
  const toggleHeight = table.fields.length > 8 ? DBML_FOOTER_HEIGHT : 8;
  return baseHeight + toggleHeight;
}

export function layoutDBMLGraph(
  graph: DBMLDiagramGraph,
  direction: "TB" | "LR" = "LR",
  expandedMap?: Map<string, boolean>,
): Map<string, { x: number; y: number }> {
  const g = new dagre.graphlib.Graph();
  g.setGraph({
    rankdir: direction,
    nodesep: 60,
    ranksep: 90,
    marginx: 40,
    marginy: 40,
  });
  g.setDefaultEdgeLabel(() => ({}));

  for (const table of graph.tables) {
    const isExpanded = expandedMap?.get(table.id) ?? true;
    g.setNode(table.id, { width: DBML_NODE_WIDTH, height: calculateTableHeight(table, isExpanded) });
  }

  for (const rel of graph.relationships) {
    const fromId = `${rel.fromSchema}.${rel.fromTable}`;
    const toId = `${rel.toSchema}.${rel.toTable}`;
    if (g.hasNode(fromId) && g.hasNode(toId)) g.setEdge(fromId, toId);
  }

  dagre.layout(g);

  const positions = new Map<string, { x: number; y: number }>();
  for (const table of graph.tables) {
    const node = g.node(table.id);
    positions.set(table.id, node ? { x: node.x - DBML_NODE_WIDTH / 2, y: node.y - (node.height ?? 100) / 2 } : { x: 0, y: 0 });
  }
  return positions;
}
