import { z } from "zod";
import { handler, createSearchParams, createBody, createParams } from "@/lib/handler";
import { getRow, updateRow, deleteRow } from "@/app/api/data/crud";
import type { UpdateRowOptions } from "@/app/api/data/types";
import { permission } from "@/lib/auth/permission";

const querySchema = createSearchParams({ schema: z.string().nullable().default(null) });

const routeParamsSchema = createParams({ connection: z.string(), table: z.string() });

const getRowQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  pk: z.string().default("{}"),
});

export const GET = handler(getRowQuery, routeParamsSchema, async function GET(req, { schema, pk }, { connection, table }) {
  await permission.connection(connection, "read");
  return await getRow(connection, schema, table, JSON.parse(pk), { signal: req.signal });
});

const patchBodySchema = createBody(
  z.object({
    pk: z.record(z.string(), z.unknown()),
    data: z.record(z.string(), z.unknown()),
    expectedUpdatedAt: z.string().optional(),
  }),
);

export const PATCH = handler(querySchema, patchBodySchema, routeParamsSchema, async function PATCH(req, qs, body, params) {
  const { schema } = qs;
  const { connection, table } = params;
  const user = await permission.connection(connection, "write");
  const opts: UpdateRowOptions = { signal: req.signal, actor: user.id };
  if (body.expectedUpdatedAt !== undefined) opts.expectedUpdatedAt = body.expectedUpdatedAt;
  const row = await updateRow(connection, schema, table, body.pk, body.data, opts);
  return { row };
});

const getDeleteBody = createBody(z.object({ pk: z.record(z.string(), z.unknown()) }));

export const DELETE = handler(querySchema, getDeleteBody, routeParamsSchema, async function DELETE(req, qs, body, params) {
  const { schema } = qs;
  const { connection, table } = params;
  const user = await permission.connection(connection, "write");
  return deleteRow(connection, schema, table, body.pk, { signal: req.signal, actor: user.id });
});
