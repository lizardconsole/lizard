import { Parser } from "@dbml/core";
import dagre from "@dagrejs/dagre";

export interface DbmlField {
  name: string;
  type: string;
  pk: boolean;
  unique: boolean;
  notNull: boolean;
  default?: string | undefined;
  note?: string | undefined;
  isForeignKey?: boolean | undefined;
}

export interface DbmlIndex {
  name?: string | undefined;
  unique?: boolean | undefined;
  pk?: boolean | undefined;
  columns: string[];
}

export interface DbmlTable {
  id: string; // e.g. "public.users" or "users"
  name: string;
  schema: string;
  headerColor: string;
  note?: string | undefined;
  fields: DbmlField[];
  indexes: DbmlIndex[];
  connection?: string | undefined;
}

export interface DbmlRelationship {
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

export interface DbmlDiagramGraph {
  tables: DbmlTable[];
  relationships: DbmlRelationship[];
  stats: {
    tableCount: number;
    fieldCount: number;
    relationshipCount: number;
  };
}

const TABLE_PALETTES = [
  "#3b82f6", // blue
  "#8b5cf6", // violet
  "#10b981", // emerald
  "#f59e0b", // amber
  "#ec4899", // pink
  "#06b6d4", // cyan
  "#6366f1", // indigo
  "#14b8a6", // teal
  "#f97316", // orange
  "#a855f7", // purple
  "#84cc16", // lime
  "#0ea5e9", // sky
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
  const key = `${schema}.${tableName}`;
  const index = stringHash(key) % TABLE_PALETTES.length;
  return TABLE_PALETTES[index] ?? "#3b82f6";
}

/**
 * Fallback regex parser for DBML in case @dbml/core fails on non-standard syntax or partial fragments
 */
function fallbackParseDbml(rawDbml: string): DbmlDiagramGraph {
  const tables: DbmlTable[] = [];
  const relationships: DbmlRelationship[] = [];

  // Match Table blocks: Table [schemaName.]tableName { ... }
  const tableBlockRegex =
    /Table\s+(?:(?:"([^"]+)"|([a-zA-Z0-9_]+))\.)?(?:"([^"]+)"|([a-zA-Z0-9_]+))\s*(?:as\s+\w+\s*)?\{([^}]+)\}/gi;
  let match: RegExpExecArray | null;

  while ((match = tableBlockRegex.exec(rawDbml)) !== null) {
    const schema = match[1] || match[2] || "public";
    const name = match[3] || match[4] || "";
    if (!name) continue;

    const body = match[5] || "";
    const id = `${schema}.${name}`;
    const fields: DbmlField[] = [];
    let tableNote: string | undefined = undefined;

    const lines = body.split("\n");
    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("//")) continue;

      if (trimmed.startsWith("note:") || trimmed.startsWith("Note:")) {
        const noteMatch = trimmed.match(/note:\s*'([^']*)'/i) || trimmed.match(/note:\s*"([^"]*)"/i);
        if (noteMatch && noteMatch[1]) tableNote = noteMatch[1];
        continue;
      }

      // Match field: "fieldName" or fieldName type [settings]
      const fieldMatch = trimmed.match(/^(?:"([^"]+)"|([a-zA-Z0-9_]+))\s+([a-zA-Z0-9_()]+)(?:\s*\[(.*)\])?/);
      if (fieldMatch) {
        const fieldName = fieldMatch[1] || fieldMatch[2] || "";
        const type = fieldMatch[3] || "text";
        const settings = fieldMatch[4] || "";

        const pk = /\bpk\b/i.test(settings) || /\bprimary\s+key\b/i.test(settings);
        const unique = /\bunique\b/i.test(settings);
        const notNull = /\bnot\s+null\b/i.test(settings);

        let defaultValue: string | undefined = undefined;
        const defaultMatch = settings.match(/default:\s*(?:`([^`]*)`|'([^']*)'|"([^"]*)"|([^\],]+))/i);
        if (defaultMatch) {
          defaultValue = defaultMatch[1] || defaultMatch[2] || defaultMatch[3] || defaultMatch[4];
        }

        let fieldNote: string | undefined = undefined;
        const noteMatch = settings.match(/note:\s*(?:'([^']*)'|"([^"]*)")/i);
        if (noteMatch) {
          fieldNote = noteMatch[1] || noteMatch[2];
        }

        fields.push({
          name: fieldName,
          type,
          pk,
          unique,
          notNull,
          default: defaultValue?.trim(),
          note: fieldNote?.trim(),
        });
      }
    }

    tables.push({
      id,
      name,
      schema,
      headerColor: getTableHeaderColor(schema, name),
      note: tableNote,
      fields,
      indexes: [],
    });
  }

  // Match Ref: schema.table.col > schema.table.col
  const refRegex =
    /Ref(?:\s+([a-zA-Z0-9_]+))?:\s*(?:(?:"([^"]+)"|([a-zA-Z0-9_]+))\.)?(?:"([^"]+)"|([a-zA-Z0-9_]+))\.(?:"([^"]+)"|([a-zA-Z0-9_]+))\s*([><-])\s*(?:(?:"([^"]+)"|([a-zA-Z0-9_]+))\.)?(?:"([^"]+)"|([a-zA-Z0-9_]+))\.(?:"([^"]+)"|([a-zA-Z0-9_]+))/gi;
  let refMatch: RegExpExecArray | null;
  let refCounter = 0;

  while ((refMatch = refRegex.exec(rawDbml)) !== null) {
    const refName = refMatch[1] || `ref_${++refCounter}`;
    const fromSchema = refMatch[2] || refMatch[3] || "public";
    const fromTable = refMatch[4] || refMatch[5] || "";
    const fromCol = refMatch[6] || refMatch[7] || "";
    const op = refMatch[8];
    const toSchema = refMatch[9] || refMatch[10] || "public";
    const toTable = refMatch[11] || refMatch[12] || "";
    const toCol = refMatch[13] || refMatch[14] || "";

    if (!fromTable || !toTable || !fromCol || !toCol) continue;

    relationships.push({
      id: refName,
      fromTable,
      fromSchema,
      fromColumns: [fromCol],
      toTable,
      toSchema,
      toColumns: [toCol],
      fromCardinality: op === ">" ? "*" : op === "<" ? "1" : "1",
      toCardinality: op === ">" ? "1" : op === "<" ? "*" : "1",
      name: refName,
      kind: "real",
    });
  }

  const fieldCount = tables.reduce((acc, t) => acc + t.fields.length, 0);

  return {
    tables,
    relationships,
    stats: {
      tableCount: tables.length,
      fieldCount,
      relationshipCount: relationships.length,
    },
  };
}

/**
 * Parses raw DBML text into a structured diagram graph model
 */
export function parseDbmlToGraph(rawDbml: string): DbmlDiagramGraph {
  if (!rawDbml || !rawDbml.trim()) {
    return { tables: [], relationships: [], stats: { tableCount: 0, fieldCount: 0, relationshipCount: 0 } };
  }

  try {
    const db = Parser.parse(rawDbml, "dbml");
    const exported = db.export();

    const tables: DbmlTable[] = [];
    const relationships: DbmlRelationship[] = [];
    const fkFieldsSet = new Set<string>();

    for (const schema of exported.schemas) {
      const schemaName = schema.name || "public";

      for (const t of schema.tables) {
        const id = `${schemaName}.${t.name}`;
        const fields: DbmlField[] = (t.fields || []).map((f) => ({
          name: f.name,
          type:
            typeof f.type === "object" && f.type !== null && "type_name" in f.type
              ? String(f.type.type_name)
              : String(f.type || "text"),
          pk: !!f.pk,
          unique: !!f.unique,
          notNull: !!f.not_null,
          default: f.dbdefault ? String(f.dbdefault.value ?? f.dbdefault) : undefined,
          note: f.note ? String(f.note) : undefined,
        }));

        const indexes: DbmlIndex[] = (t.indexes || []).map((idx) => ({
          name: idx.name,
          unique: !!idx.unique,
          pk: !!idx.pk,
          columns: (idx.columns || []).map((c) => String(c.value ?? c)),
        }));

        tables.push({
          id,
          name: t.name,
          schema: schemaName,
          headerColor: t.headerColor ? String(t.headerColor) : getTableHeaderColor(schemaName, t.name),
          note: t.note ? String(t.note) : undefined,
          fields,
          indexes,
        });
      }

      for (const r of schema.refs || []) {
        if (r.endpoints && r.endpoints.length >= 2) {
          const ep1 = r.endpoints[0];
          const ep2 = r.endpoints[1];
          if (!ep1 || !ep2) continue;

          const fromSchema = ep1.schemaName || schemaName;
          const fromTable = ep1.tableName;
          const fromCols = ep1.fieldNames || [];

          const toSchema = ep2.schemaName || schemaName;
          const toTable = ep2.tableName;
          const toCols = ep2.fieldNames || [];

          for (const col of fromCols) {
            fkFieldsSet.add(`${fromSchema}.${fromTable}.${col}`);
          }

          const isVirtual = (r.name || "").includes("virtual") || (r.name || "").startsWith("vfk_");

          relationships.push({
            id: r.name || `${fromTable}_${toTable}_${fromCols.join("_")}`,
            fromTable,
            fromSchema,
            fromColumns: fromCols,
            toTable,
            toSchema,
            toColumns: toCols,
            fromCardinality: ep1.relation || "*",
            toCardinality: ep2.relation || "1",
            name: r.name,
            kind: isVirtual ? "virtual" : "real",
          });
        }
      }
    }

    // Mark foreign key fields
    for (const t of tables) {
      for (const f of t.fields) {
        if (fkFieldsSet.has(`${t.schema}.${t.name}.${f.name}`)) {
          f.isForeignKey = true;
        }
      }
    }

    const fieldCount = tables.reduce((acc, t) => acc + t.fields.length, 0);

    // If @dbml/core parsed 0 tables (maybe due to format), try fallback
    if (tables.length === 0) {
      return fallbackParseDbml(rawDbml);
    }

    return {
      tables,
      relationships,
      stats: {
        tableCount: tables.length,
        fieldCount,
        relationshipCount: relationships.length,
      },
    };
  } catch (_e) {
    // If @dbml/core fails, fallback gracefully to our regex parser
    return fallbackParseDbml(rawDbml);
  }
}

export const DBML_NODE_WIDTH = 280;
export const DBML_HEADER_HEIGHT = 42;
export const DBML_FIELD_HEIGHT = 26;
export const DBML_INDEX_HEIGHT = 22;
export const DBML_FOOTER_HEIGHT = 24;

export function calculateTableHeight(table: DbmlTable, expanded = true): number {
  const visibleFields = expanded ? table.fields.length : Math.min(table.fields.length, 8);
  const baseHeight = DBML_HEADER_HEIGHT + visibleFields * DBML_FIELD_HEIGHT;
  const toggleHeight = table.fields.length > 8 ? DBML_FOOTER_HEIGHT : 8;
  return baseHeight + toggleHeight;
}

/**
 * Layout graph using Dagre
 */
export function layoutDbmlGraph(
  graph: DbmlDiagramGraph,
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
    const height = calculateTableHeight(table, isExpanded);
    g.setNode(table.id, { width: DBML_NODE_WIDTH, height });
  }

  for (const rel of graph.relationships) {
    const fromId = `${rel.fromSchema}.${rel.fromTable}`;
    const toId = `${rel.toSchema}.${rel.toTable}`;
    if (g.hasNode(fromId) && g.hasNode(toId)) {
      g.setEdge(fromId, toId);
    }
  }

  dagre.layout(g);

  const positions = new Map<string, { x: number; y: number }>();
  for (const table of graph.tables) {
    const node = g.node(table.id);
    if (node) {
      // Dagre gives center coordinates; convert to top-left
      positions.set(table.id, {
        x: node.x - DBML_NODE_WIDTH / 2,
        y: node.y - (node.height ?? 100) / 2,
      });
    } else {
      positions.set(table.id, { x: 0, y: 0 });
    }
  }

  return positions;
}
