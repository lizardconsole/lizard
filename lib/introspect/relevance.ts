import type { Catalog, ConnectionCatalog, SchemaTable } from "@/lib/types";
import { qualifiedName } from "@/lib/utils";
import { findTableIn, incomingFksFor, catalogIndex, inScope, schemaTables } from "./catalog-index";

interface ConnectionTable {
  conn: ConnectionCatalog;
  table: SchemaTable;
}

interface ScopedTable extends ConnectionTable {
  key: string;
}

export interface MatchedTableScore {
  connection: string;
  schema: string | null;
  table: string;
  tableInfo: SchemaTable;
  score: number;
  matchedReasons: string[];
}

export interface SubgraphResult {
  isPruned: boolean;
  seedTables: MatchedTableScore[];
  subgraphTableKeys: Set<string>; // "connection.schema.table" or "schema.table"
  subgraphTables: ConnectionTable[];
  otherTables: ConnectionTable[];
}

const STOP_WORDS = new Set([
  "a",
  "about",
  "all",
  "an",
  "and",
  "are",
  "as",
  "at",
  "be",
  "by",
  "can",
  "count",
  "data",
  "database",
  "db",
  "each",
  "every",
  "find",
  "for",
  "from",
  "get",
  "give",
  "group",
  "have",
  "how",
  "i",
  "in",
  "is",
  "it",
  "list",
  "many",
  "me",
  "much",
  "my",
  "number",
  "of",
  "on",
  "or",
  "per",
  "please",
  "query",
  "record",
  "records",
  "row",
  "rows",
  "select",
  "show",
  "sql",
  "table",
  "tables",
  "tell",
  "the",
  "their",
  "there",
  "to",
  "total",
  "us",
  "what",
  "when",
  "where",
  "which",
  "who",
  "with",
  "would",
]);

interface TableScore {
  score: number;
  reasons: string[];
}

export function tokenizeQuestion(text: string): string[] {
  const normalized = text
    .toLowerCase()
    .replace(/[^\w\s_]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const words = normalized.split(" ").filter((w) => w.length >= 2 && !STOP_WORDS.has(w));

  const tokens = new Set<string>();
  for (const w of words) {
    tokens.add(w);
    // Add singular/plural variants
    if (w.endsWith("ies") && w.length > 4) tokens.add(w.slice(0, -3) + "y");
    else if (w.endsWith("es") && w.length > 3) tokens.add(w.slice(0, -2));
    else if (w.endsWith("s") && w.length > 3) tokens.add(w.slice(0, -1));

    // Handle snake_case splitting
    if (w.includes("_")) {
      for (const part of w.split("_")) {
        if (part.length >= 2 && !STOP_WORDS.has(part)) tokens.add(part);
      }
    }
  }

  return Array.from(tokens);
}

export function tableQualifiedKey(connectionName: string, schema: string | null, table: string): string {
  return qualifiedName(connectionName, schema, table);
}

export function scoreTable(table: SchemaTable, connection: ConnectionCatalog, tokens: string[]): TableScore {
  if (tokens.length === 0) return { score: 0, reasons: [] };

  let score = 0;
  const reasons: string[] = [];

  const tableNameLower = table.name.toLowerCase();
  const tableTokens = tableNameLower.split(/[_\s-]+/);

  // 1. Table Name Matches
  for (const t of tokens) {
    if (tableNameLower === t) {
      score += 100;
      reasons.push(`table name exact match "${t}"`);
    } else if (tableTokens.includes(t)) {
      score += 70;
      reasons.push(`table token match "${t}"`);
    } else if (tableNameLower.includes(t) || (t.length > 3 && t.includes(tableNameLower))) {
      score += 40;
      reasons.push(`table name partial match "${t}"`);
    }
  }

  // 2. Column Name Matches
  for (const col of table.columns) {
    const colNameLower = col.name.toLowerCase();
    const colTokens = colNameLower.split(/[_\s-]+/);

    for (const t of tokens) {
      if (colNameLower === t) {
        score += 35;
        reasons.push(`column "${col.name}" match "${t}"`);
      } else if (colTokens.includes(t)) {
        score += 25;
        reasons.push(`column token "${col.name}" match "${t}"`);
      }

      // Check enum values
      for (const ev of col.enum?.values ?? []) {
        if (ev.toLowerCase() === t) {
          score += 45;
          reasons.push(`enum value "${ev}" in column "${col.name}"`);
        }
      }

      for (const label of Object.values(col.enum?.labels ?? {})) {
        if (label.toLowerCase().includes(t)) {
          score += 15;
          reasons.push(`enum label "${label}" in column "${col.name}"`);
        }
      }
    }

    // Column comments
    if (col.comment) {
      const commentLower = col.comment.toLowerCase();
      for (const t of tokens) {
        if (commentLower.includes(t)) {
          score += 15;
          reasons.push(`column comment on "${col.name}" mentions "${t}"`);
        }
      }
    }
  }

  // 3. Table Comment & Tags
  if (table.comment) {
    const commentLower = table.comment.toLowerCase();
    for (const t of tokens) {
      if (commentLower.includes(t)) {
        score += 20;
        reasons.push(`table comment mentions "${t}"`);
      }
    }
  }

  if (connection.tags) {
    for (const tag of connection.tags) {
      const tagLower = tag.toLowerCase();
      for (const t of tokens) {
        if (tagLower.includes(t)) {
          score += 10;
        }
      }
    }
  }

  return { score, reasons };
}

export interface RelevanceOptions {
  minScoreThreshold?: number;
  maxSeeds?: number;
  maxTotalSubgraph?: number;
}

export function findRelevantTableSubgraph(
  catalog: Catalog,
  question: string,
  scope?: string[],
  options: RelevanceOptions = {},
): SubgraphResult {
  const minScoreThreshold = options.minScoreThreshold ?? 25;
  const maxSeeds = options.maxSeeds ?? 6;
  const maxTotalSubgraph = options.maxTotalSubgraph ?? 20;

  const tokens = tokenizeQuestion(question);

  // Collect all scoped tables
  const allScopedTables: ScopedTable[] = [];
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const table of schemaTables(conn)) {
      allScopedTables.push({ conn, table, key: tableQualifiedKey(conn.connectionName, table.schema, table.name) });
    }
  }

  // If there are few total tables (e.g. <= 8), no pruning is necessary
  if (allScopedTables.length <= 8 || tokens.length === 0) {
    const subgraphTableKeys = new Set(allScopedTables.map((t) => t.key));
    return {
      isPruned: false,
      seedTables: [],
      subgraphTableKeys,
      subgraphTables: allScopedTables.map(({ conn, table }) => ({ conn, table })),
      otherTables: [],
    };
  }

  // Score all tables
  const scoredTables: MatchedTableScore[] = [];
  for (const item of allScopedTables) {
    const { score, reasons } = scoreTable(item.table, item.conn, tokens);
    if (score > 0) {
      scoredTables.push({
        connection: item.conn.connectionName,
        schema: item.table.schema,
        table: item.table.name,
        tableInfo: item.table,
        score,
        matchedReasons: reasons,
      });
    }
  }

  scoredTables.sort((a, b) => b.score - a.score);

  // If no tables scored above zero, or if top score is very weak, do not prune
  const qualifyingSeeds = scoredTables.filter((s) => s.score >= minScoreThreshold).slice(0, maxSeeds);

  if (qualifyingSeeds.length === 0) {
    const subgraphTableKeys = new Set(allScopedTables.map((t) => t.key));
    return {
      isPruned: false,
      seedTables: [],
      subgraphTableKeys,
      subgraphTables: allScopedTables.map(({ conn, table }) => ({ conn, table })),
      otherTables: [],
    };
  }

  // Expand Subgraph via 1-hop and 2-hop FKs
  const includedKeys = new Set<string>();
  for (const seed of qualifyingSeeds) {
    includedKeys.add(tableQualifiedKey(seed.connection, seed.schema, seed.table));
  }

  const catIdx = catalogIndex(catalog);

  // 1-Hop Expansion for each seed table
  for (const seed of qualifyingSeeds) {
    const conn = catIdx.byName.get(seed.connection);
    if (!conn) continue;

    // A. Outgoing FKs from seed table
    for (const fk of seed.tableInfo.foreignKeys) {
      const targetTable = findTableIn(conn, fk.referencedSchema, fk.referencedTable);
      if (targetTable) {
        includedKeys.add(tableQualifiedKey(conn.connectionName, fk.referencedSchema, fk.referencedTable));
      }
    }

    // B. Incoming FKs referencing seed table
    const incoming = incomingFksFor(conn, seed.schema, seed.table);
    for (const inc of incoming) {
      includedKeys.add(tableQualifiedKey(conn.connectionName, seed.schema, inc.fromTable));
    }

    // C. Virtual FKs
    const vfks = catIdx.vfksByConnection.get(seed.connection) ?? [];
    for (const vfk of vfks) {
      const fromConnName = catIdx.nameById.get(vfk.fromConnection) ?? vfk.fromConnection;
      const toConnName = catIdx.nameById.get(vfk.toConnection) ?? vfk.toConnection;

      if (fromConnName === seed.connection && vfk.fromSchema === seed.schema && vfk.fromTable === seed.table) {
        includedKeys.add(tableQualifiedKey(toConnName, vfk.toSchema, vfk.toTable));
      } else if (toConnName === seed.connection && vfk.toSchema === seed.schema && vfk.toTable === seed.table) {
        includedKeys.add(tableQualifiedKey(fromConnName, vfk.fromSchema, vfk.fromTable));
      }
    }
  }

  // If subgraph is within budget, include junction tables connecting any 2 included tables
  if (includedKeys.size < maxTotalSubgraph) {
    for (const item of allScopedTables) {
      if (includedKeys.has(item.key)) continue;
      let connectionsCount = 0;
      for (const fk of item.table.foreignKeys) {
        const targetKey = tableQualifiedKey(item.conn.connectionName, fk.referencedSchema, fk.referencedTable);
        if (includedKeys.has(targetKey)) connectionsCount++;
      }
      if (connectionsCount >= 2) {
        includedKeys.add(item.key);
      }
    }
  }

  // Separate subgraph tables from other tables
  const subgraphTables: ConnectionTable[] = [];
  const otherTables: ConnectionTable[] = [];

  for (const item of allScopedTables) {
    if (includedKeys.has(item.key)) {
      subgraphTables.push({ conn: item.conn, table: item.table });
    } else {
      otherTables.push({ conn: item.conn, table: item.table });
    }
  }

  return {
    isPruned: otherTables.length > 0,
    seedTables: qualifyingSeeds,
    subgraphTableKeys: includedKeys,
    subgraphTables,
    otherTables,
  };
}
