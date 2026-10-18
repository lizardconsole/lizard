import { Parser } from "@dbml/core";
import {
  getTableHeaderColor,
  type DbmlDiagramGraph,
  type DbmlField,
  type DbmlIndex,
  type DbmlRelationship,
  type DbmlTable,
} from "@/lib/dbml-diagram-graph";

function graphOf(tables: DbmlTable[], relationships: DbmlRelationship[]): DbmlDiagramGraph {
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

function fallbackParseDbml(rawDbml: string): DbmlDiagramGraph {
  const tables: DbmlTable[] = [];
  const relationships: DbmlRelationship[] = [];

  const tableBlockRegex = /Table\s+(?:(?:"([^"]+)"|([a-zA-Z0-9_]+))\.)?(?:"([^"]+)"|([a-zA-Z0-9_]+))\s*(?:as\s+\w+\s*)?\{([^}]+)\}/gi;
  let match: RegExpExecArray | null;

  while ((match = tableBlockRegex.exec(rawDbml)) !== null) {
    const schema = match[1] || match[2] || "public";
    const name = match[3] || match[4] || "";
    if (!name) continue;

    const fields: DbmlField[] = [];
    let tableNote: string | undefined = undefined;

    for (const line of (match[5] || "").split("\n")) {
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("//")) continue;

      if (trimmed.startsWith("note:") || trimmed.startsWith("Note:")) {
        const noteMatch = trimmed.match(/note:\s*'([^']*)'/i) || trimmed.match(/note:\s*"([^"]*)"/i);
        if (noteMatch && noteMatch[1]) tableNote = noteMatch[1];
        continue;
      }

      const fieldMatch = trimmed.match(/^(?:"([^"]+)"|([a-zA-Z0-9_]+))\s+([a-zA-Z0-9_()]+)(?:\s*\[(.*)\])?/);
      if (!fieldMatch) continue;
      const settings = fieldMatch[4] || "";
      const defaultMatch = settings.match(/default:\s*(?:`([^`]*)`|'([^']*)'|"([^"]*)"|([^\],]+))/i);
      const noteMatch = settings.match(/note:\s*(?:'([^']*)'|"([^"]*)")/i);
      fields.push({
        name: fieldMatch[1] || fieldMatch[2] || "",
        type: fieldMatch[3] || "text",
        pk: /\bpk\b/i.test(settings) || /\bprimary\s+key\b/i.test(settings),
        unique: /\bunique\b/i.test(settings),
        notNull: /\bnot\s+null\b/i.test(settings),
        default: (defaultMatch && (defaultMatch[1] || defaultMatch[2] || defaultMatch[3] || defaultMatch[4]))?.trim(),
        note: (noteMatch && (noteMatch[1] || noteMatch[2]))?.trim(),
      });
    }

    tables.push({
      id: `${schema}.${name}`,
      name,
      schema,
      headerColor: getTableHeaderColor(schema, name),
      note: tableNote,
      fields,
      indexes: [],
    });
  }

  const refRegex =
    /Ref(?:\s+([a-zA-Z0-9_]+))?:\s*(?:(?:"([^"]+)"|([a-zA-Z0-9_]+))\.)?(?:"([^"]+)"|([a-zA-Z0-9_]+))\.(?:"([^"]+)"|([a-zA-Z0-9_]+))\s*([><-])\s*(?:(?:"([^"]+)"|([a-zA-Z0-9_]+))\.)?(?:"([^"]+)"|([a-zA-Z0-9_]+))\.(?:"([^"]+)"|([a-zA-Z0-9_]+))/gi;
  let refMatch: RegExpExecArray | null;
  let refCounter = 0;

  while ((refMatch = refRegex.exec(rawDbml)) !== null) {
    const refName = refMatch[1] || `ref_${++refCounter}`;
    const fromTable = refMatch[4] || refMatch[5] || "";
    const fromCol = refMatch[6] || refMatch[7] || "";
    const op = refMatch[8];
    const toTable = refMatch[11] || refMatch[12] || "";
    const toCol = refMatch[13] || refMatch[14] || "";
    if (!fromTable || !toTable || !fromCol || !toCol) continue;

    relationships.push({
      id: refName,
      fromTable,
      fromSchema: refMatch[2] || refMatch[3] || "public",
      fromColumns: [fromCol],
      toTable,
      toSchema: refMatch[9] || refMatch[10] || "public",
      toColumns: [toCol],
      fromCardinality: op === ">" ? "*" : "1",
      toCardinality: op === "<" ? "*" : "1",
      name: refName,
      kind: "real",
    });
  }

  return graphOf(tables, relationships);
}

export function parseDbmlToGraph(rawDbml: string): DbmlDiagramGraph {
  if (!rawDbml.trim()) return graphOf([], []);

  try {
    const exported = Parser.parse(rawDbml, "dbml").export();
    const tables: DbmlTable[] = [];
    const relationships: DbmlRelationship[] = [];
    const fkFields = new Set<string>();

    for (const schema of exported.schemas) {
      const schemaName = schema.name || "public";

      for (const t of schema.tables) {
        const fields: DbmlField[] = (t.fields || []).map((f) => ({
          name: f.name,
          type:
            typeof f.type === "object" && f.type !== null && "type_name" in f.type ? String(f.type.type_name) : String(f.type || "text"),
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
          id: `${schemaName}.${t.name}`,
          name: t.name,
          schema: schemaName,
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
        for (const col of fromCols) fkFields.add(`${fromSchema}.${ep1.tableName}.${col}`);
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

    for (const t of tables) {
      for (const f of t.fields) {
        if (fkFields.has(`${t.schema}.${t.name}.${f.name}`)) f.isForeignKey = true;
      }
    }

    return tables.length === 0 ? fallbackParseDbml(rawDbml) : graphOf(tables, relationships);
  } catch {
    return fallbackParseDbml(rawDbml);
  }
}
