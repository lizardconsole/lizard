import { ok, fail } from "@/lib/api";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { requireUser } from "@/lib/auth/session";
import { readableConnectionIds } from "@/lib/auth/store";
import {
  getConnection,
  listVirtualFksForConnection,
  listTableOverridesForConnection,
  listColumnOverridesForConnection,
} from "@/lib/metadata/store";
import { bothEndsReadable } from "@/app/api/virtual-fks/access";
import type { SchemaDetail } from "@/lib/types";
import { NextResponse } from "next/server";

// `schema` is only meaningful for Postgres (a connection can have many). For
// MySQL/Mongo, where a connection has exactly one synthetic schema, it's
// optional and this resolves to that single schema automatically.
//
// Introspects only this one connection (getConnectionCatalog), not the whole
// fleet — this route is the busiest catalog consumer (every sidebar schema
// expand, every browse page), so fanning out to every registered connection
// here (as it used to, via getCatalog()) just to serve one of them was the
// bigger version of the same problem /api/catalog had.
export async function GET(req: Request, { params }: { params: Promise<{ connection: string }> }) {
  try {
    const user = await requireUser();
    const { connection } = await params;
    const schema = new URL(req.url).searchParams.get("schema");
    const connConfig = getConnection(connection);
    if (!connConfig || connConfig.disabled) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    const readable = readableConnectionIds(user);
    if (readable !== "all" && !readable.has(connConfig.id)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    const conn = await getConnectionCatalog(connConfig);
    if (conn.error) {
      return NextResponse.json({ error: conn.error }, { status: 502 });
    }
    // Omitted schema resolves to the connection's one schema (MySQL/Mongo),
    // or Postgres's conventional "public" default when there are several.
    const schemaObj = schema
      ? conn.schemas.find((s) => s.name === schema)
      : ((conn.schemas.length === 1 ? conn.schemas[0] : undefined) ?? conn.schemas.find((s) => s.name === "public"));
    if (!schemaObj) {
      return NextResponse.json({ error: "Schema not found" }, { status: 404 });
    }

    const response: SchemaDetail = {
      ...schemaObj,
      // Access to this connection doesn't imply access to whatever a virtual
      // FK points at, and the far end's schema/table/column names ride along
      // in the relationship — so cross-connection ones are dropped unless
      // both ends are readable.
      virtualFks: listVirtualFksForConnection(conn.connectionId)
        .filter(bothEndsReadable(readable))
        .flatMap((v) => {
          const from = getConnection(v.fromConnection);
          const to = getConnection(v.toConnection);
          if (!from || !to) return [];
          return [
            {
              ...v,
              fromConnectionName: from.name,
              fromConnectionEngine: from.engine,
              toConnectionName: to.name,
              toConnectionEngine: to.engine,
            },
          ];
        }),
      tableOverrides: listTableOverridesForConnection(conn.connectionId),
      columnOverrides: listColumnOverridesForConnection(conn.connectionId),
    };
    return ok(response);
  } catch (e) {
    return fail(e);
  }
}
