import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import type { ConnectionConfig, TableInfo, TableOverride } from "@/lib/types";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { resolveTable } from "@/app/api/data/crud";
import { CrudError } from "@/lib/errors";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { permission } from "@/lib/auth/permission";
import { requestTimezone } from "@/lib/timezone";
import { listTableOverridesForConnection, setTableOverride } from "@/lib/metadata/store";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { invalidateSearchTargets } from "@/lib/data/global-search";

type Params = ParamsProps<ConnectionTableParams>;

interface KeyCheckRow {
  duplicates: number | string | null;
  nulls: number | string | null;
}

const bodySchema = z.object({ columns: z.array(z.string().min(1)).min(1) });

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

async function assertUnique(req: Request, conn: ConnectionConfig, table: TableInfo, columns: string[]): Promise<void> {
  if (conn.engine === "mongo") return;
  const dialect = getDialect(conn.engine);
  const target = dialect.supportsSchemas
    ? `${dialect.quoteIdent(table.schema)}.${dialect.quoteIdent(table.name)}`
    : dialect.quoteIdent(table.name);
  const cols = columns.map((c) => dialect.quoteIdent(c));
  const sql = `SELECT
    (SELECT count(*) FROM (SELECT 1 AS one FROM ${target} GROUP BY ${cols.join(", ")} HAVING count(*) > 1) dup) AS duplicates,
    (SELECT count(*) FROM ${target} WHERE ${cols.map((c) => `${c} IS NULL`).join(" OR ")}) AS nulls`;
  const client = await getClient(conn, "read", await requestTimezone(), { signal: req.signal });
  try {
    const { rows } = await client.query(sql, undefined, { signal: req.signal });
    const row = rows[0] as unknown as KeyCheckRow | undefined;
    const duplicates = Number(row?.duplicates ?? 0);
    const nulls = Number(row?.nulls ?? 0);
    const label = columns.join(", ");
    if (duplicates > 0) throw new CrudError(`${label} has ${plural(duplicates, "repeated value")}, so it can't identify a row`, 409);
    if (nulls > 0) throw new CrudError(`${label} is empty in ${plural(nulls, "row")}, so it can't identify a row`, 409);
  } finally {
    client.release();
  }
}

async function saveKey(conn: ConnectionConfig, table: TableInfo, primaryKey: string[] | null): Promise<void> {
  const current = resolveTableOverride(await listTableOverridesForConnection(conn.id), conn.id, table.schema, table.name);
  const next: TableOverride = {
    connectionId: conn.id,
    schema: table.schema,
    table: table.name,
    hidden: current?.hidden ?? false,
    displayColumn: current?.displayColumn ?? null,
    label: current?.label ?? null,
    note: current?.note ?? null,
    primaryKey,
    searchable: current?.searchable ?? true,
    defaultSort: current?.defaultSort ?? null,
    defaultSortDir: current?.defaultSortDir ?? null,
    tags: current?.tags ?? [],
  };
  await setTableOverride(next);
  invalidateSearchTargets();
}

export async function PATCH(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await permission.metadata(connection);
    const schema = new URL(req.url).searchParams.get("schema") ?? undefined;
    const { columns } = bodySchema.parse(await req.json());
    const { conn, table: tbl } = await resolveTable(connection, schema, table);
    if (tbl.primaryKey.length > 0) throw new CrudError(`${tbl.name} already has a primary key`, 409);
    const unknown = columns.find((c) => !tbl.columns.some((col) => col.name === c));
    if (unknown) throw new CrudError(`Unknown column: ${unknown}`, 400);
    await assertUnique(req, conn, tbl, columns);
    await saveKey(conn, tbl, columns);
    return ok({ primaryKey: columns });
  } catch (e) {
    return fail(e);
  }
}

export async function DELETE(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await permission.metadata(connection);
    const schema = new URL(req.url).searchParams.get("schema") ?? undefined;
    const { conn, table: tbl } = await resolveTable(connection, schema, table);
    await saveKey(conn, tbl, null);
    return ok({ primaryKey: null });
  } catch (e) {
    return fail(e);
  }
}
