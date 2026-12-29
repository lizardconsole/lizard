import { z } from "zod";
import { ok } from "@/lib/api";
import { abort, createBody, createSearchParams, handler } from "@/lib/handler";
import { addConnection, listConnectionsPage, getConnection } from "@/lib/metadata/store";
import { testConnection } from "../../database/postgres/pool";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { allowedSchemaList, connectionSchema, redact } from "@/lib/connections-shared";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";
import { DB_ENGINES, type DBEngine } from "@/lib/types";
import { assertStoredFile, claimStorageKey } from "./file-connection";
import { storageConnectionFormat } from "@/lib/storage-formats";
import { assertStorageConnection } from "@/app/api/database/duckdb/storage/tables";

const getQuery = createSearchParams({
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
  tags: z.array(z.string()).default([]),
  engine: z.enum(DB_ENGINES as [DBEngine, ...DBEngine[]]).optional(),
  team: z.string().optional(),
});

export const GET = handler(getQuery, async function GET(_req, { q, limit, offset, tags, engine, team }) {
  const user = await permission("session");
  const [readable, managed] = await Promise.all([readableConnectionIds(user), permission.managed(user)]);
  const teamMemberId = user.isAdmin ? undefined : user.id;
  const { rows, total } = await listConnectionsPage({ q, tags, engine, teamId: team, teamMemberId, readable, limit, offset });
  const page = rows.map((c) => ({ ...redact(c), managed: managed === "all" || managed.has(c.id) }));
  return ok(page, { headers: { "X-Total-Count": String(total) } });
});

const getBody = createBody(connectionSchema.and(z.object({ cloneFrom: z.string().optional() })));

export const POST = handler(getBody, async function POST(_req, body) {
  await permission.admin();
  if (await getConnection(body.name)) {
    abort.conflict(`A connection named "${body.name}" already exists`);
  }

  let readPassword = body.readPassword;
  let writeUser = body.writeUser;
  let writePassword = body.writePassword;

  if (body.cloneFrom) {
    const source = await getConnection(body.cloneFrom);
    if (source) {
      if (!readPassword) readPassword = source.readPassword;
      if (writeUser === undefined || writeUser === null) writeUser = source.writeUser;
      if (!writePassword) writePassword = source.writePassword;
    }
  }

  const isFile = body.engine === "duckdb";
  let host = body.host;
  if (isFile && storageConnectionFormat(host)) {
    await assertStorageConnection(host);
  } else if (isFile) {
    await assertStoredFile(host);
    host = await claimStorageKey(host);
  }

  const conn = await addConnection({
    name: body.name,
    label: body.label ?? null,
    engine: body.engine,
    host,
    port: body.port,
    database: body.database,
    readUser: isFile ? "" : body.readUser,
    readPassword: isFile ? "" : readPassword,
    writeUser: isFile ? null : (writeUser ?? null),
    writePassword: isFile ? null : (writePassword ?? null),
    ssl: isFile ? false : body.ssl,
    allowedSchemas: isFile ? null : allowedSchemaList(body.allowedSchemas),
    options: body.options ?? null,
    readOnly: isFile ? true : (body.readOnly ?? false),
    tags: body.tags ?? [],
    description: body.description ?? null,
  });
  invalidateCatalog();
  const status = await testConnection(conn);
  return ok({ ...redact(conn), status }, { status: 201 });
});
