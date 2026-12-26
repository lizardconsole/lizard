import {
  POSTGRES_DEFAULT_SCHEMA,
  type DBEngine,
  type IndexInfo,
  type IndexSuggestion,
  type SchemaTable,
  type TableInfo,
} from "@/lib/types";
import { NUL, qualifiedName } from "@/lib/utils";
import { ident } from "@/lib/database/query";

const MAX_INDEX_NAME_LENGTH: Partial<Record<DBEngine, number>> = {
  postgres: 63,
  mysql: 64,
};

export const INDEX_APPLY_BATCH_SIZE = 50;

export interface IndexCandidate {
  table: SchemaTable;
  columns: string[];
}

function startsWith(indexColumns: string[], columns: string[]): boolean {
  return columns.length <= indexColumns.length && columns.every((column, i) => indexColumns[i] === column);
}

function coveringIndexes(table: TableInfo): IndexInfo[] {
  const indexes = table.indexes.filter((index) => !index.partial && !index.invalid && index.method.toLowerCase() === "btree");
  const hasPrimaryIndex = indexes.some((index) => index.primary);
  if (table.primaryKey.length === 0 || hasPrimaryIndex) return indexes;
  return [...indexes, { name: "PRIMARY KEY", columns: table.primaryKey, unique: true, primary: true, method: "btree", partial: false }];
}

export function existingCoveringIndex(table: TableInfo, columns: string[]): string | null {
  return coveringIndexes(table).find((index) => startsWith(index.columns, columns))?.name ?? null;
}

function candidateKey(table: SchemaTable, columns: string[]): string {
  return qualifiedName(table.schema, table.name, ...columns);
}

export function foldRedundantCandidates<T extends IndexCandidate>(candidates: T[], combine: (into: T, from: T) => T): T[] {
  const kept = new Map<string, T>();
  const prefixOwner = new Map<string, string>();
  for (const candidate of candidates.toSorted((a, b) => b.columns.length - a.columns.length)) {
    const owner = prefixOwner.get(candidateKey(candidate.table, candidate.columns));
    if (owner) {
      kept.set(owner, combine(kept.get(owner)!, candidate));
      continue;
    }
    const key = candidateKey(candidate.table, candidate.columns);
    kept.set(key, candidate);
    for (let length = 1; length <= candidate.columns.length; length++) {
      const prefix = candidateKey(candidate.table, candidate.columns.slice(0, length));
      if (!prefixOwner.has(prefix)) prefixOwner.set(prefix, key);
    }
  }
  return [...kept.values()];
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_+|_+$/g, "");
}

function shortHash(value: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) {
    hash ^= value.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, "0");
}

export function indexName(engine: DBEngine, table: string, columns: string[]): string {
  const limit = MAX_INDEX_NAME_LENGTH[engine] ?? 63;
  const name = `idx_${slug(table)}_${columns.map(slug).join("_")}`;
  if (name.length <= limit) return name;
  const suffix = `_${shortHash([table, ...columns].join(NUL))}`;
  return `${name.slice(0, limit - suffix.length).replace(/_+$/, "")}${suffix}`;
}

export interface CreateIndexOptions {
  concurrent: boolean;
}

export interface IndexScriptOptions extends CreateIndexOptions {
  connection: string;
  engine: DBEngine;
}

export function createIndexSql(
  engine: DBEngine,
  schema: string | null,
  table: string,
  columns: string[],
  name: string,
  { concurrent }: CreateIndexOptions = { concurrent: true },
): string {
  const dialect = engine === "mysql" ? "mysql" : "postgres";
  if (dialect === "postgres") schema ??= POSTGRES_DEFAULT_SCHEMA;
  const tableRef = schema ? `${ident(schema, dialect)}.${ident(table, dialect)}` : ident(table, dialect);
  const target = `${ident(name, dialect)} ON ${tableRef} (${columns.map((c) => ident(c, dialect)).join(", ")});`;
  if (engine === "mysql") return `CREATE INDEX ${target}`;
  const keyword = concurrent ? "CREATE INDEX CONCURRENTLY IF NOT EXISTS" : "CREATE INDEX IF NOT EXISTS";
  return `${keyword} ${target}`;
}

export function dropInvalidIndexSql(schema: string | null, name: string, { concurrent }: CreateIndexOptions): string {
  return `DROP INDEX ${concurrent ? "CONCURRENTLY " : ""}IF EXISTS ${ident(schema ?? POSTGRES_DEFAULT_SCHEMA, "postgres")}.${ident(name, "postgres")};`;
}

function commentLine(text: string): string {
  return `-- ${text.replace(/\s+/g, " ").trim()}`;
}

function scriptHeader({ connection, engine, concurrent }: IndexScriptOptions, count: number): string[] {
  const lines = [
    commentLine(`${count} suggested index${count === 1 ? "" : "es"} for "${connection}" (${engine === "mysql" ? "MySQL" : "PostgreSQL"})`),
  ];
  if (engine === "mysql") {
    lines.push(commentLine("Each statement commits on its own and builds online. Re-running fails on indexes that already exist."));
  } else if (concurrent) {
    lines.push(
      commentLine("CONCURRENTLY does not block writes but cannot run inside a transaction: run this in psql, or one statement at a time."),
      commentLine("If a build fails it leaves an INVALID index that IF NOT EXISTS will skip. Find them with:"),
      commentLine("SELECT indexrelid::regclass FROM pg_index WHERE NOT indisvalid;  then DROP INDEX CONCURRENTLY <name>; and re-run."),
    );
  } else {
    lines.push(commentLine("Runs as a single script in any tool, but each build blocks writes to its table until it finishes."));
  }
  return lines;
}

export function buildIndexScript(suggestions: IndexSuggestion[], options: IndexScriptOptions): string {
  const blocks = suggestions.map((s) => {
    const panels = s.panels.map((p) => p.title || "Untitled panel").join(", ");
    const summary = [s.impact, panels, s.reason].filter(Boolean).join(" · ");
    return [commentLine(summary), createIndexSql(options.engine, s.schema, s.table, s.columns, s.name, options)].join("\n");
  });
  return [scriptHeader(options, suggestions.length).join("\n"), ...blocks].join("\n\n") + "\n";
}
