import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { requireConnectionAccess } from "@/lib/auth/session";
import { invalidateSearchTargets } from "@/lib/data/global-search";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import {
  addVirtualFk,
  getTableOverride,
  listVirtualFksForConnection,
  logAudit,
  setTableOverride,
} from "@/lib/metadata/store";

const tableSchema = z.object({
  schema: z.string().min(1),
  table: z.string().min(1),
  label: z.string().min(1).max(120),
  tags: z.array(z.string().min(1).max(40)).max(8).default([]),
  note: z.string().max(240).default(""),
});

const relationshipSchema = z.object({
  fromSchema: z.string().min(1),
  fromTable: z.string().min(1),
  toSchema: z.string().min(1),
  toTable: z.string().min(1),
  pairs: z
    .array(z.object({ from: z.string().min(1), to: z.string().min(1) }))
    .min(1)
    .max(4),
  label: z.string().max(120).nullable().default(null),
  joinHint: z.string().max(240).nullable().default(null),
});

const bodySchema = z.object({
  connectionId: z.string().min(1),
  tables: z.array(tableSchema).default([]),
  relationships: z.array(relationshipSchema).default([]),
});

function mergeTags(existing: string[], incoming: string[]): string[] {
  const merged = new Map(existing.map((t) => [t.toLowerCase(), t]));
  for (const tag of incoming) merged.set(tag.toLowerCase(), tag);
  return [...merged.values()];
}

export async function POST(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    const user = await requireConnectionAccess(body.connectionId, "write");

    for (const t of body.tables) {
      const existing = getTableOverride(body.connectionId, t.schema, t.table);
      setTableOverride({
        connectionId: body.connectionId,
        schema: t.schema,
        table: t.table,
        hidden: existing?.hidden ?? false,
        displayColumn: existing?.displayColumn ?? null,
        label: t.label,
        note: t.note || existing?.note || null,
        primaryKey: existing?.primaryKey ?? null,
        searchable: existing?.searchable ?? false,
        defaultSort: existing?.defaultSort ?? null,
        defaultSortDir: existing?.defaultSortDir ?? null,
        tags: mergeTags(existing?.tags ?? [], t.tags),
      });
    }

    const existingFks = listVirtualFksForConnection(body.connectionId);
    const seen = new Set(
      existingFks.map(
        (v) =>
          `${v.fromSchema}.${v.fromTable}|${v.toSchema}.${v.toTable}|${v.pairs.map((p) => `${p.from}>${p.to}`).join(",")}`,
      ),
    );
    let relationships = 0;
    for (const r of body.relationships) {
      const key = `${r.fromSchema}.${r.fromTable}|${r.toSchema}.${r.toTable}|${r.pairs.map((p) => `${p.from}>${p.to}`).join(",")}`;
      if (seen.has(key)) continue;
      seen.add(key);
      addVirtualFk({
        fromConnection: body.connectionId,
        fromSchema: r.fromSchema,
        fromTable: r.fromTable,
        toConnection: body.connectionId,
        toSchema: r.toSchema,
        toTable: r.toTable,
        pairs: r.pairs,
        constants: [],
        label: r.label,
        joinHint: r.joinHint,
      });
      relationships += 1;
    }

    if (body.tables.length > 0) invalidateSearchTargets();
    if (relationships > 0) invalidateCatalog(body.connectionId);

    logAudit({
      actor: user.id,
      action: "ai_doctor_applied",
      sql: `${body.tables.length} table labels, ${relationships} virtual relationships`,
      connections: [body.connectionId],
      rowCount: body.tables.length + relationships,
    });

    return ok({ tables: body.tables.length, relationships });
  } catch (e) {
    return fail(e);
  }
}
