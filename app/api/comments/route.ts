import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { listRecordComments, addRecordComment } from "@/lib/metadata/store";
import { canonicalPkKey } from "@/lib/data/pk-key";
import { publish, commentTopic } from "@/lib/live-broadcast";
import { requireConnectionAccess } from "@/lib/auth/session";

const getQuery = createSearchParams({
  connectionId: z.string().optional(),
  schema: z.string().optional(),
  table: z.string().optional(),
  pk: z.string().optional(),
});

export async function GET(req: Request) {
  try {
    const query = getQuery(req);
    if (!query.connectionId || !query.schema || !query.table || !query.pk) {
      return fail(new Error("connectionId, schema, table and pk are required"));
    }
    await requireConnectionAccess(query.connectionId, "read");
    const pkKey = canonicalPkKey(JSON.parse(query.pk));
    return ok(await listRecordComments(query.connectionId, query.schema, query.table, pkKey));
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
    const user = await requireConnectionAccess(b.connectionId, "read");
    const created = await addRecordComment({
      authorId: user.id,
      authorName: user.name ?? user.email,
      connectionId: b.connectionId,
      schema: b.schema,
      table: b.table,
      pkKey: canonicalPkKey(b.pk),
      body: b.body,
    });
    publish(commentTopic(b.connectionId, b.schema, b.table, canonicalPkKey(b.pk)), {
      type: "comment",
      action: "create",
      commentId: created.id,
    });
    return ok(created, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
