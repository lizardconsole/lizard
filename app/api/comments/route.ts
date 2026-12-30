import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, createSearchParams, handler } from "@/lib/handler";
import { listRecordComments, addRecordComment } from "@/lib/metadata/store";
import { canonicalPkKey } from "@/lib/data/pk-key";
import { tableBus } from "@/lib/table-bus";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  connectionId: z.string().min(1),
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
  pk: z.string().min(1),
});

export const GET = handler(getQuery, async function GET(_req, query) {
  await permission.connection(query.connectionId, "read");
  const pkKey = canonicalPkKey(JSON.parse(query.pk));
  return await listRecordComments(query.connectionId, query.schema, query.table, pkKey);
});

const getBody = createBody(
  z.object({
    connectionId: z.string().min(1),
    schema: z.string().nullable().default(null),
    table: z.string().min(1),
    pk: z.record(z.string(), z.unknown()),
    body: z.string().min(1).max(10_000),
  }),
);

export const POST = handler(getBody, async function POST(_req, b) {
  const user = await permission.connection(b.connectionId, "read");
  const record = { connectionId: b.connectionId, schema: b.schema, table: b.table, pkKey: canonicalPkKey(b.pk) };
  const created = await addRecordComment({
    authorId: user.id,
    authorName: user.name ?? user.email,
    ...record,
    body: b.body,
  });
  tableBus.publishComment(record, { type: "comment", action: "create", commentId: created.id });
  return ok(created, { status: 201 });
});
