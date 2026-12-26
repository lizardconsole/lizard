import { z } from "zod";
import { abort, createBody, createParams, createSearchParams, handler } from "@/lib/handler";
import { resolveTable } from "@/app/api/data/crud";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { permission } from "@/lib/auth/permission";
import { requestTimezone } from "@/lib/timezone";
import { assertSafeFragment } from "@/lib/guard/expr-guard";
import { GuardError } from "@/lib/guard/guard";

const getQuery = createSearchParams({ schema: z.string().nullable().default(null) });
const getBody = createBody(z.object({ expression: z.string().min(1) }));
const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const POST = handler(getQuery, getBody, getRouteParams, async function POST(req, { schema }, { expression }, { connection, table }) {
  await permission.metadata(connection);
  const { conn, table: tbl } = await resolveTable(connection, schema, table);
  if (conn.engine === "mongo") abort.badRequest("Computed columns aren't supported for Mongo connections");

  try {
    assertSafeFragment(expression);
  } catch (e) {
    if (e instanceof GuardError) return { ok: false, error: e.message };
    throw e;
  }

  const dialect = getDialect(conn.engine);
  const fqtn = dialect.tableRef(conn.name, tbl.schema, tbl.name);
  const sql = `SELECT (${expression}) AS __check FROM ${fqtn} LIMIT 0`;

  const timezone = await requestTimezone();
  const client = await getClient(conn, "read", timezone, { signal: req.signal });
  try {
    await client.query(sql, undefined, { signal: req.signal });
    return { ok: true };
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  } finally {
    client.release();
  }
});
