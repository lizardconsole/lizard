import type { ConnectionCatalog, Relation, VirtualFk } from "@/lib/types";
import { SAME_SCHEMA, isPattern, resolveToSchema, vfkMatchesSource } from "./virtual-fk";
import { qualifiedName } from "@/lib/utils";

export function buildRelations(catalog: ConnectionCatalog, schema: string | null, virtualFks: VirtualFk[]): Relation[] {
  const connectionId = catalog.connectionId;
  const relations = new Map<string, Relation>();

  for (const s of catalog.schemas) {
    for (const t of s.tables) {
      for (const fk of t.foreignKeys) {
        if (s.name !== schema && fk.referencedSchema !== schema) continue;
        const id = `real:${qualifiedName(s.name, t.name)}:${fk.constraintName}`;
        relations.set(id, {
          id,
          name: fk.constraintName,
          virtualId: null,
          from: { connectionId, schema: s.name, table: t.name, columns: fk.columns },
          to: { connectionId, schema: fk.referencedSchema, table: fk.referencedTable, columns: fk.referencedColumns },
          constants: [],
        });
      }
    }
  }

  for (const v of virtualFks) {
    const sources =
      v.fromConnection === connectionId
        ? catalog.schemas.flatMap((s) =>
            s.tables.filter((t) => vfkMatchesSource(v, connectionId, s.name, t.name)).map((t) => ({ schema: s.name, table: t.name })),
          )
        : isPattern(v.fromSchema) || isPattern(v.fromTable)
          ? []
          : [{ schema: v.fromSchema, table: v.fromTable }];

    for (const source of sources) {
      const toSchema =
        v.fromConnection === connectionId ? resolveToSchema(v, source.schema) : v.toSchema === SAME_SCHEMA ? source.schema : v.toSchema;
      const touchesSchema =
        (v.fromConnection === connectionId && source.schema === schema) || (v.toConnection === connectionId && toSchema === schema);
      if (!touchesSchema || isPattern(toSchema) || isPattern(v.toTable)) continue;
      const id = `${v.id}:${qualifiedName(source.schema, source.table)}`;
      relations.set(id, {
        id,
        name: v.label,
        virtualId: v.id,
        from: { connectionId: v.fromConnection, schema: source.schema, table: source.table, columns: v.pairs.map((p) => p.from) },
        to: { connectionId: v.toConnection, schema: toSchema, table: v.toTable, columns: v.pairs.map((p) => p.to) },
        constants: v.constants,
      });
    }
  }

  return [...relations.values()];
}
