import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { addConnection, listConnections, listConnectionsByTags, getConnection } from "@/lib/metadata/store";
import { testConnection } from "../../database/postgres/pool";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { connectionSchema, redact } from "@/lib/connections-shared";
import { requireUser, requireAdmin } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { DEFAULT_PAGE_SIZE, PAGE_MAX_SIZE } from "@/config";

const getQuery = createSearchParams({
  q: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(PAGE_MAX_SIZE).default(DEFAULT_PAGE_SIZE),
  offset: z.coerce.number().int().min(0).default(0),
  tags: z.array(z.string()).default([]),
});

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const readable = readableConnectionIds(user);
    const query = getQuery(req);
    const q = query.q;

    let conns = listConnectionsByTags(query.tags).filter((c) => readable === "all" || readable.has(c.id));

    if (q) {
      const term = q.trim().toLowerCase();
      conns = conns.filter((c) => c.name.toLowerCase().includes(term) || c.database.toLowerCase().includes(term));
    }

    const total = conns.length;
    const page = conns.slice(query.offset, query.offset + query.limit).map(redact);
    return ok(page, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    await requireAdmin();
    const rawBody = await req.json();
    const body = connectionSchema.parse(rawBody);
    if (listConnections().some((c) => c.name === body.name)) {
      return fail(new Error(`A connection named "${body.name}" already exists`));
    }

    let readPassword = body.readPassword;
    let writeUser = body.writeUser;
    let writePassword = body.writePassword;

    if (rawBody.cloneFrom) {
      const source = getConnection(rawBody.cloneFrom);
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

    const conn = addConnection({
      name: body.name,
      label: body.label ?? null,
      engine: body.engine,
      host: body.host,
      port: body.port,
      database: body.database,
      readUser: body.readUser,
      readPassword: readPassword,
      writeUser: writeUser ?? null,
      writePassword: writePassword ?? null,
      ssl: body.ssl,
      allowedSchemas: body.allowedSchemas?.length ? body.allowedSchemas : null,
      options: body.options ?? null,
      readOnly: body.readOnly ?? false,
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
