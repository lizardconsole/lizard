import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { AI_DOCTOR_MAX_TAGS_PER_TABLE } from "@/config";
import { requireConnectionAccess } from "@/lib/auth/session";
import { invalidateSearchTargets } from "@/lib/data/global-search";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import {
  addVirtualFk,
  listTableOverridesForConnection,
  listVirtualFksForConnection,
  logAudit,
  setTableOverride,
  transaction,
} from "@/lib/metadata/store";

const tableSchema = z.object({
  schema: z.string().min(1),
  table: z.string().min(1),
  label: z.string().min(1).max(300),
  tags: z.array(z.string().min(1).max(100)).max(Math.max(16, AI_DOCTOR_MAX_TAGS_PER_TABLE)).default([]),
  note: z.string().max(4000).nullish().default(""),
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

interface VirtualFkIdentity {
  fromConnection: string;
  fromSchema: string;
  fromTable: string;
  toConnection: string;
  toSchema: string;
  toTable: string;
  pairs: { from: string; to: string }[];
}

function virtualFkKey(fk: VirtualFkIdentity): string {
  const pairs = fk.pairs.map((p) => `${p.from}>${p.to}`).join(",");
  return `${fk.fromConnection}:${fk.fromSchema}.${fk.fromTable}|${fk.toConnection}:${fk.toSchema}.${fk.toTable}|${pairs}`;
}

export async function POST(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    const user = await requireConnectionAccess(body.connectionId, "write");

    const relationships = transaction(() => {
      const storedOverrides = listTableOverridesForConnection(body.connectionId);
      for (const t of body.tables) {
        const existing = resolveTableOverride(storedOverrides, body.connectionId, t.schema, t.table);
        setTableOverride({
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

      const seen = new Set(listVirtualFksForConnection(body.connectionId).map(virtualFkKey));
      let added = 0;
      for (const r of body.relationships) {
        const key = virtualFkKey({ ...r, fromConnection: body.connectionId, toConnection: body.connectionId });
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

    return ok({ tables: body.tables.length, relationships });
  } catch (e) {
    return fail(e);
  }
}
