import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { handler, createSearchParams } from "@/lib/handler";
import { addConnection, listConnections, listConnectionsByTags, getConnection } from "@/lib/metadata/store";
import { testConnection } from "../../database/postgres/pool";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { connectionSchema, redact } from "@/lib/connections-shared";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";
import { DB_ENGINES, type DbEngine } from "@/lib/types";
import { assertStoredFile, claimStorageKey } from "./file-connection";
import { storageConnectionFormat } from "@/lib/storage-formats";
import { assertStorageConnection } from "@/app/api/database/duckdb/storage/tables";

const getQuery = createSearchParams({
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
  tags: z.array(z.string()).default([]),
  engine: z.enum(DB_ENGINES as [DbEngine, ...DbEngine[]]).optional(),
});

export const GET = handler.schema(getQuery, async function GET(_req, { q, limit, offset, tags, engine }) {
  const user = await permission();
  const [readable, managed] = await Promise.all([readableConnectionIds(user), permission.managed(user)]);

  let conns = (await listConnectionsByTags(tags)).filter(
    (c) => (readable === "all" || readable.has(c.id)) && (!engine || c.engine === engine),
  );

  if (q) {
    const term = q.trim().toLowerCase();
    conns = conns.filter((c) => c.name.toLowerCase().includes(term) || c.database.toLowerCase().includes(term));
  }

  const total = conns.length;
  const page = conns.slice(offset, offset + limit).map((c) => ({ ...redact(c), managed: managed === "all" || managed.has(c.id) }));
  return ok(page, { headers: { "X-Total-Count": String(total) } });
});

export async function POST(req: Request) {
  try {
    await permission.admin();
    const rawBody = await req.json();
    const body = connectionSchema.parse(rawBody);
    if ((await listConnections()).some((c) => c.name === body.name)) {
      return fail(new Error(`A connection named "${body.name}" already exists`));
    }

    let readPassword = body.readPassword;
    let writeUser = body.writeUser;
    let writePassword = body.writePassword;

    if (rawBody.cloneFrom) {
      const source = await getConnection(rawBody.cloneFrom);
      if (source) {
        if (!readPassword) {
          readPassword = source.readPassword;
        }
        if (writeUser === undefined || writeUser === null) {
          writeUser = source.writeUser;
        }
        if (!writePassword) {
          writePassword = source.writePassword;
        }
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
      allowedSchemas: isFile ? null : body.allowedSchemas?.length ? body.allowedSchemas : null,
      options: body.options ?? null,
      readOnly: isFile ? true : (body.readOnly ?? false),
      tags: body.tags ?? [],
      description: body.description ?? null,
    });
    invalidateCatalog();
    const status = await testConnection(conn);
    return ok({ ...redact(conn), status }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
