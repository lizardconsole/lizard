import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { resolveTable } from "@/app/api/data/crud";
import { CrudError } from "@/lib/errors";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { requireConnectionAccess } from "@/lib/auth/session";
import { requestTimezone } from "@/lib/timezone";
import { assertSafeFragment } from "@/lib/guard/expr-guard";
import { GuardError } from "@/lib/guard/guard";

type Params = { params: Promise<{ connection: string; table: string }> };

// Test-runs a candidate virtual-column expression against the real table and
// reports success or the database's own rejection — the DB is the validator,
// not a hand-rolled expression parser (see plan doc). Always 200s with an
// { ok } body: a rejected expression is an expected outcome the settings UI
// shows inline, not a request failure.
export async function POST(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "write");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const { expression } = z.object({ expression: z.string().min(1) }).parse(await req.json());

    const { conn, table: tbl } = await resolveTable(connection, schema, table);
    if (conn.engine === "mongo") {
      throw new CrudError("Computed columns aren't supported for Mongo connections", 400);
    }

    try {
      assertSafeFragment(expression);
    } catch (e) {
      if (e instanceof GuardError) return ok({ ok: false, error: e.message });
      throw e;
    }

    const dialect = getDialect(conn.engine);
    const fqtn = dialect.supportsSchemas
      ? `${dialect.quoteIdent(tbl.schema)}.${dialect.quoteIdent(tbl.name)}`
      : dialect.quoteIdent(tbl.name);
    const sql = `SELECT (${expression}) AS __check FROM ${fqtn} LIMIT 0`;

    const timezone = await requestTimezone();
    const client = await getClient(conn, "read", timezone, { signal: req.signal });
    try {
      await client.query(sql, undefined, { signal: req.signal });
      return ok({ ok: true });
    } catch (e) {
      return ok({ ok: false, error: e instanceof Error ? e.message : String(e) });
    } finally {
      client.release();
    }
  } catch (e) {
    return fail(e);
  }
}
