import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { addConnection, listConnections, listConnectionsByTags, listConnectionTags } from "@/lib/metadata/store";
import { testConnection } from "../database/postgres/pool";
import { invalidateCatalog } from "@/lib/introspect/catalog";
import { connectionSchema, redact } from "@/lib/connections-shared";
import { requireUser, requireAdmin } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import { DEFAULT_CONNECTION_PAGE, MAX_CONNECTION_PAGE } from "@/config";

export async function GET(req: Request) {
  try {
    const user = await requireUser();
    const readable = readableConnectionIds(user);
    const url = new URL(req.url);

    // `tags` narrows to connections carrying every one of them, served by the
    // in-memory tag index (see listConnectionsByTags). Applied before the
    // readable filter is irrelevant either way — both are cheap — but keeping
    // the access check last means a tag can never widen what someone sees.
    const tagFilter = (url.searchParams.get("tags") ?? "")
      .split(",")
      .map((t) => t.trim())
      .filter(Boolean);
    let conns = listConnectionsByTags(tagFilter).filter((c) => readable === "all" || readable.has(c.id));

    // `q` backs the connection pickers (see ConnectionsCombobox): a fleet runs
    // to thousands, so they search rather than load the registry. Matching the
    // database name too, since several connections often share a name prefix
    // and differ only by which database they point at.
    const q = url.searchParams.get("q");
    if (q) {
      const term = q.trim().toLowerCase();
      conns = conns.filter((c) => c.name.toLowerCase().includes(term) || c.database.toLowerCase().includes(term));
    }

    // Always capped, with or without `q`. This used to return the entire
    // readable registry whenever `q` was absent, which at a database per
    // microservice is thousands of rows shipped to the browser on a request
    // that only ever fills a dropdown. Callers that need more page through it.
    const limit = Math.min(
      MAX_CONNECTION_PAGE,
      Math.max(1, Number(url.searchParams.get("limit")) || DEFAULT_CONNECTION_PAGE),
    );
    const total = conns.length;
    const page = conns.slice(0, limit).map(redact);
    // The array shape is what every existing caller reads, so the count rides
    // along in a header rather than wrapping the body in an envelope.
    return ok(page, { headers: { "X-Total-Count": String(total) } });
  } catch (e) {
    return fail(e);
  }
}

import { getConnection } from "@/lib/metadata/store";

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
    });
    invalidateCatalog();
    const status = await testConnection(conn);
    return ok({ ...redact(conn), status }, { status: 201 });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
