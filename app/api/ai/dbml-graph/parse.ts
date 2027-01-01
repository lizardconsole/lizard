import { Parser } from "@dbml/core";
import { CrudError } from "@/lib/errors";
import { notes } from "@/lib/introspect/notes";
import { logger } from "@/lib/logger";
import {
  getTableHeaderColor,
  type DBMLDiagramGraph,
  type DBMLField,
  type DBMLIndex,
  type DBMLRelationship,
  type DBMLTable,
} from "@/lib/dbml-diagram-graph";

interface DBMLFieldType {
  type_name: string;
  schemaName: string | null;
}

interface RawTableSchema {
  name: string;
  schemaName: string | null;
}

function graphOf(tables: DBMLTable[], relationships: DBMLRelationship[]): DBMLDiagramGraph {
  return {
    tables,
    relationships,
    stats: {
      tableCount: tables.length,
      fieldCount: tables.reduce((acc, t) => acc + t.fields.length, 0),
      relationshipCount: relationships.length,
    },
  };
}

interface ParsedDBML {
  qualified: Set<string>;
  exported: ReturnType<ReturnType<typeof Parser.parseJSONToDatabase>["export"]>;
}

interface ParsedPiece {
  tables: DBMLTable[];
  relationships: DBMLRelationship[];
}

function parseDBML(rawDBML: string): ParsedDBML | null {
  try {
    const raw = Parser.parseDBMLToJSON(rawDBML);
    const qualified = new Set(
      (raw.tables as unknown as RawTableSchema[]).flatMap((t) => (t.schemaName ? [`${t.schemaName}.${t.name}`] : [])),
    );
    return { qualified, exported: Parser.parseJSONToDatabase(raw).export() };
  } catch (err) {
    logger.error({ err }, "failed to parse DBML for the schema diagram");
    return null;
  }
}

function relationshipKey(r: DBMLRelationship): string {
  return `${r.fromSchema}.${r.fromTable}(${r.fromColumns.join(",")})>${r.toSchema}.${r.toTable}(${r.toColumns.join(",")})`;
}

export function parseDBMLToGraph(pieces: string[]): DBMLDiagramGraph {
  const texts = pieces.filter((p) => p.trim());
  if (texts.length === 0) return graphOf([], []);

  const parsed = texts.flatMap((text) => {
    const result = parseDBML(text);
    return result ? [graphPiece(result)] : [];
  });
  if (parsed.length === 0) throw new CrudError("This schema text isn't valid DBML, so it can't be drawn", 400);

  const tables = new Map<string, DBMLTable>();
  for (const table of parsed.flatMap((p) => p.tables)) {
    const seen = tables.get(table.id);
    if (!seen || table.fields.length > seen.fields.length) tables.set(table.id, table);
  }

  const relationships = new Map<string, DBMLRelationship>();
  for (const r of parsed.flatMap((p) => p.relationships)) {
    if (!tables.has(`${r.fromSchema}.${r.fromTable}`) || !tables.has(`${r.toSchema}.${r.toTable}`)) continue;
    const key = relationshipKey(r);
    if (!relationships.has(key)) relationships.set(key, r);
  }

  const fkFields = new Set([...relationships.values()].flatMap((r) => r.fromColumns.map((c) => `${r.fromSchema}.${r.fromTable}.${c}`)));
  const merged = [...tables.values()].map((t) => ({
    ...t,
    fields: t.fields.map((f) => (fkFields.has(`${t.schema}.${t.name}.${f.name}`) ? { ...f, isForeignKey: true } : f)),
  }));

  return graphOf(merged, [...relationships.values()]);
}

function enumNotes({ schemas }: ParsedDBML["exported"]): Map<string, string> {
  const found = new Map<string, string>();
  for (const schema of schemas) {
    for (const e of schema.enums) {
      const values = e.values.map((v) => (v.note ? `${v.name} = ${v.note}` : v.name));
      found.set(`${schema.name || "public"}.${e.name}`, `enum: ${values.join(" | ")}`);
    }
  }
  return found;
}

function graphPiece({ qualified, exported }: ParsedDBML): ParsedPiece {
  const tables: DBMLTable[] = [];
  const relationships: DBMLRelationship[] = [];
  const enums = enumNotes(exported);

  for (const schema of exported.schemas) {
    const schemaName = schema.name || "public";
    const enumNote = (type: DBMLFieldType) =>
      enums.get(`${type.schemaName || "public"}.${type.type_name}`) ?? enums.get(`${schemaName}.${type.type_name}`);

    for (const t of schema.tables) {
      const fields: DBMLField[] = (t.fields || []).map((f) => ({
        name: f.name,
        type: typeof f.type === "object" && f.type !== null && "type_name" in f.type ? String(f.type.type_name) : String(f.type || "text"),
        pk: !!f.pk,
        unique: !!f.unique,
        notNull: !!f.not_null,
        default: f.dbdefault ? String(f.dbdefault.value ?? f.dbdefault) : undefined,
        note: notes(f.note ? String(f.note) : null, enumNote(f.type as DBMLFieldType)) ?? undefined,
      }));
      const indexes: DBMLIndex[] = (t.indexes || []).map((idx) => ({
        name: idx.name,
        unique: !!idx.unique,
        pk: !!idx.pk,
        columns: (idx.columns || []).map((c) => String(c.value ?? c)),
      }));
      tables.push({
        id: `${schemaName}.${t.name}`,
        name: t.name,
        schema: schemaName,
        displaySchema: qualified.has(`${schemaName}.${t.name}`) ? schemaName : null,
        headerColor: t.headerColor ? String(t.headerColor) : getTableHeaderColor(schemaName, t.name),
        note: t.note ? String(t.note) : undefined,
        fields,
        indexes,
      });
    }

    for (const r of schema.refs || []) {
      const [ep1, ep2] = r.endpoints ?? [];
      if (!ep1 || !ep2) continue;
      const fromSchema = ep1.schemaName || schemaName;
      const fromCols = ep1.fieldNames || [];
      const isVirtual = (r.name || "").includes("virtual") || (r.name || "").startsWith("vfk_");
      relationships.push({
        id: r.name || `${ep1.tableName}_${ep2.tableName}_${fromCols.join("_")}`,
        fromTable: ep1.tableName,
        fromSchema,
        fromColumns: fromCols,
        toTable: ep2.tableName,
        toSchema: ep2.schemaName || schemaName,
        toColumns: ep2.fieldNames || [],
        fromCardinality: ep1.relation || "*",
        toCardinality: ep2.relation || "1",
        name: r.name,
        kind: isVirtual ? "virtual" : "real",
      });
    }
  }

  return { tables, relationships };
}
