import type { ConnectionConfig, SchemaTable, TableOverride } from "@/lib/types";
import { z } from "zod";
import { abort, createBody, createParams, createSearchParams, handler } from "@/lib/handler";
import { resolveTable } from "@/app/api/data/crud";
import { CrudError } from "@/lib/errors";
import { getClient } from "@/app/api/database";
import { getDialect } from "@/app/api/database/registry";
import { permission } from "@/lib/auth/permission";
import { requestTimezone } from "@/lib/timezone";
import { listTableOverridesForConnection, setTableOverride } from "@/lib/metadata/store";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { invalidateSearchTargets } from "@/lib/data/global-search";

interface KeyCheckRow {
  duplicates: number | string | null;
  nulls: number | string | null;
}

function plural(n: number, word: string): string {
  return `${n.toLocaleString()} ${word}${n === 1 ? "" : "s"}`;
}

async function assertUnique(req: Request, conn: ConnectionConfig, table: SchemaTable, columns: string[]): Promise<void> {
  if (conn.engine === "mongo") return;
  const dialect = getDialect(conn.engine);
  const target = dialect.tableRef(conn.name, table.schema, table.name);
  const cols = columns.map((c) => dialect.ident(c));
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

async function saveKey(conn: ConnectionConfig, table: SchemaTable, primaryKey: string[] | null): Promise<void> {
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

const getQuery = createSearchParams({ schema: z.string().nullable().default(null) });
const getBody = createBody(z.object({ columns: z.array(z.string().min(1)).min(1) }));
const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const PATCH = handler(getQuery, getBody, getRouteParams, async function PATCH(req, { schema }, { columns }, { connection, table }) {
  await permission.metadata(connection);
  const { conn, table: tbl } = await resolveTable(connection, schema, table);
  if (tbl.primaryKey.length > 0) abort.conflict(`${tbl.name} already has a primary key`);
  const unknown = columns.find((c) => !tbl.columns.some((col) => col.name === c));
  if (unknown) abort.badRequest(`Unknown column: ${unknown}`);
  await assertUnique(req, conn, tbl, columns);
  await saveKey(conn, tbl, columns);
  return { primaryKey: columns };
});

export const DELETE = handler(getQuery, getRouteParams, async function DELETE(_req, { schema }, { connection, table }) {
  await permission.metadata(connection);
  const { conn, table: tbl } = await resolveTable(connection, schema, table);
  await saveKey(conn, tbl, null);
  return { primaryKey: null };
});
