import type { ConnectionTableParams } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { handler, createSearchParams, createBody, createParams, type RouteContext } from "@/lib/handler";
import { getRow, updateRow, deleteRow, type UpdateRowOptions } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = RouteContext<ConnectionTableParams>;

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const pk = JSON.parse(url.searchParams.get("pk") ?? "{}");
    const result = await getRow(connection, schema, table, pk, { signal: req.signal });
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}

const querySchema = createSearchParams({ schema: z.string().optional() });

const routeParamsSchema = createParams({ connection: z.string(), table: z.string() });

const patchBodySchema = createBody(
  z.object({
    pk: z.record(z.string(), z.unknown()),
    data: z.record(z.string(), z.unknown()),
    expectedUpdatedAt: z.string().optional(),
  }),
);

export const PATCH = handler.schema(querySchema, patchBodySchema, routeParamsSchema, async function PATCH(req, qs, body, params) {
  const { schema } = qs;
  const { connection, table } = params;
  const user = await requireConnectionAccess(connection, "write");
  const opts: UpdateRowOptions = { signal: req.signal, actor: user.id };
  if (body.expectedUpdatedAt !== undefined) opts.expectedUpdatedAt = body.expectedUpdatedAt;
  const row = await updateRow(connection, schema, table, body.pk, body.data, opts);
  return { row };
});

const getDeleteBody = createBody(z.object({ pk: z.record(z.string(), z.unknown()) }));

export const DELETE = handler.schema(querySchema, getDeleteBody, routeParamsSchema, async function DELETE(req, qs, body, params) {
  const { schema } = qs;
  const { connection, table } = params;
  const user = await requireConnectionAccess(connection, "write");
  return deleteRow(connection, schema, table, body.pk, { signal: req.signal, actor: user.id });
});
