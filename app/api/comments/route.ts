import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { listRecordComments, addRecordComment, canonicalPkKey } from "@/lib/metadata/store";
import { requireConnectionAccess } from "@/lib/auth/session";

const getQuery = createSearchParams({
  connectionId: z.string().optional(),
  schema: z.string().optional(),
  table: z.string().optional(),
  pk: z.string().optional(),
});

// Per-record comments (Phase 8.9). Lizard-side only; the target DB is never
// touched. Keyed by a canonical PK string so any caller referencing the same
// row sees the same thread.
export async function GET(req: Request) {
  try {
    const query = getQuery(new URL(req.url));
    if (!query.connectionId || !query.schema || !query.table || !query.pk) {
      return fail(new Error("connectionId, schema, table and pk are required"));
    }
    // Comment text routinely quotes the row it's attached to, so a thread is
    // only readable by someone who could read that row in the first place.
    await requireConnectionAccess(query.connectionId, "read");
    const pkKey = canonicalPkKey(JSON.parse(query.pk));
    return ok(listRecordComments(query.connectionId, query.schema, query.table, pkKey));
  } catch (e) {
    return fail(e);
  }
}

const postSchema = z.object({
  connectionId: z.string().min(1),
  schema: z.string().min(1),
  table: z.string().min(1),
  pk: z.record(z.string(), z.unknown()),
  body: z.string().min(1).max(10_000),
});

export async function POST(req: Request) {
  try {
    const b = postSchema.parse(await req.json());
    // Read access, not write: commenting annotates Lizard's own metadata and
    // never touches the target DB, so it tracks "can you see this record",
    // not "can you edit it". Without any check, an unrelated user could
    // inject content into a thread on a connection they can't even read.
    const user = await requireConnectionAccess(b.connectionId, "read");
    const created = addRecordComment({
      authorId: user.id,
      authorName: user.name ?? user.email,
      connectionId: b.connectionId,
      schema: b.schema,
      table: b.table,
      pkKey: canonicalPkKey(b.pk),
      body: b.body,
    });
    return ok(created, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
