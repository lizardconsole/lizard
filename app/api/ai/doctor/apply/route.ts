import type { ColumnPair } from "@/lib/types/options";
import { z } from "zod";
import { handler } from "@/lib/handler";
import { LLM_DOCTOR_MAX_TAGS_PER_TABLE } from "@/config";
import { permission } from "@/lib/auth/permission";
import { invalidateSearchTargets } from "@/lib/data/global-search";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import {
  addVirtualFk,
  listTableOverridesForConnection,
  listVirtualFksForConnection,
  setTableOverride,
  transaction,
} from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { qualifiedName } from "@/lib/utils";

const tableSchema = z.object({
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
  label: z.string().min(1).max(300),
  tags: z.array(z.string().min(1).max(100)).max(Math.max(16, LLM_DOCTOR_MAX_TAGS_PER_TABLE)).default([]),
  note: z.string().max(4000).nullish().default(""),
});

const relationshipSchema = z.object({
  fromSchema: z.string().nullable().default(null),
  fromTable: z.string().min(1),
  toSchema: z.string().nullable().default(null),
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

interface VirtualFkIdentity {
  fromConnection: string;
  fromSchema: string | null;
  fromTable: string;
  toConnection: string;
  toSchema: string | null;
  toTable: string;
  pairs: ColumnPair[];
}

function virtualFkKey(fk: VirtualFkIdentity): string {
  const pairs = fk.pairs.map((p) => `${p.from}>${p.to}`).join(",");
  return `${fk.fromConnection}:${qualifiedName(fk.fromSchema, fk.fromTable)}|${fk.toConnection}:${qualifiedName(fk.toSchema, fk.toTable)}|${pairs}`;
}

export const POST = handler(async function POST(req) {
  const body = bodySchema.parse(await req.json());
  const user = await permission.manage(body.connectionId);

  const relationships = await transaction(async () => {
    const storedOverrides = await listTableOverridesForConnection(body.connectionId);
    for (const t of body.tables) {
      const existing = resolveTableOverride(storedOverrides, body.connectionId, t.schema, t.table);
      await setTableOverride({
        connectionId: body.connectionId,
        schema: t.schema,
        table: t.table,
        hidden: existing?.hidden ?? false,
        displayColumn: existing?.displayColumn ?? null,
        label: t.label,
        note: existing?.note || t.note || null,
        primaryKey: existing?.primaryKey ?? null,
        searchable: existing?.searchable ?? true,
        defaultSort: existing?.defaultSort ?? null,
        defaultSortDir: existing?.defaultSortDir ?? null,
        tags: mergeTags(existing?.tags ?? [], t.tags),
      });
    }

    const seen = new Set((await listVirtualFksForConnection(body.connectionId)).map(virtualFkKey));
    let added = 0;
    for (const r of body.relationships) {
      const key = virtualFkKey({ ...r, fromConnection: body.connectionId, toConnection: body.connectionId });
      if (seen.has(key)) continue;
      seen.add(key);
      await addVirtualFk({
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
      added += 1;
    }
    return added;
  });

  if (body.tables.length > 0 || relationships > 0) {
    invalidateCatalog(body.connectionId);
    invalidateSearchTargets();
  }

  logAudit({
    actor: user.id,
    action: "ai_doctor_applied",
    sql: `${body.tables.length} table labels, ${relationships} virtual relationships`,
    connections: [body.connectionId],
    rowCount: body.tables.length + relationships,
  });

  return { tables: body.tables.length, relationships };
});
