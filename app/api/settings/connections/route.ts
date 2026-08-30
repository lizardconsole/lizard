import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { addConnection, listConnections, listConnectionsByTags, getConnection } from "@/lib/metadata/store";
import { testConnection } from "../../database/postgres/pool";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { connectionSchema, redact } from "@/lib/connections-shared";
import { requireUser, requireAdmin } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { DEFAULT_CONNECTION_PAGE, MAX_CONNECTION_PAGE } from "@/config";

const getQuery = createSearchParams({
  q: z.string().optional(),
  limit: z.coerce.number().catch(DEFAULT_CONNECTION_PAGE),
  // Repeated ?tags=a&tags=b keys — standard HTML multi-value form encoding,
  // not a comma-joined single value.
  tags: z.array(z.string()).default([]),
});

// Full connection management — every (redacted) field, search, tag
// filtering, create. Backs Settings > Connections. See /api/connections for
// the lean, disabled-excluded picker every other "choose a connection" UI
// uses instead.
export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const readable = readableConnectionIds(user);
    const query = getQuery(new URL(req.url));
    const q = query.q;

    // Always capped, with or without `q`. This used to return the entire
    // readable registry whenever `q` was absent, which at a database per
    // microservice is thousands of rows shipped to the browser on a request
    // that only ever fills a page of a table. Callers that need more page
    // through it.
    const limit = Math.min(MAX_CONNECTION_PAGE, Math.max(1, query.limit));

    // `tags` narrows to connections carrying every one of them, served by the
    // in-memory tag index (see listConnectionsByTags). Applied before the
    // readable filter is irrelevant either way — both are cheap — but keeping
    // the access check last means a tag can never widen what someone sees.
    let conns = listConnectionsByTags(query.tags).filter((c) => readable === "all" || readable.has(c.id));

    if (q) {
      const term = q.trim().toLowerCase();
      conns = conns.filter((c) => c.name.toLowerCase().includes(term) || c.database.toLowerCase().includes(term));
    }

    const total = conns.length;
    const page = conns.slice(0, limit).map(redact);
    // The array shape is what every existing caller reads, so the count rides
    // along in a header rather than wrapping the body in an envelope.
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
      readOnly: body.readOnly,
      tags: body.tags,
      description: body.description ?? null,
    });
    invalidateCatalog();
    const status = await testConnection(conn);
    return ok({ ...redact(conn), status }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
