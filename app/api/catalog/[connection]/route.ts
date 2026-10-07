import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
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

export async function GET(req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await requireUser();
    const { connection } = await params;
    const schema = new URL(req.url).searchParams.get("schema");
    const connConfig = await getConnection(connection);
    if (!connConfig || connConfig.disabled) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    const readable = await readableConnectionIds(user);
    if (readable !== "all" && !readable.has(connConfig.id)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    const conn = await getConnectionCatalog(connConfig);
    if (conn.error) {
      return NextResponse.json({ error: conn.error }, { status: 502 });
    }
    const schemaObj = schema
      ? conn.schemas.find((s) => s.name === schema)
      : ((conn.schemas.length === 1 ? conn.schemas[0] : undefined) ?? conn.schemas.find((s) => s.name === "public"));
    if (!schemaObj) {
      return NextResponse.json({ error: "Schema not found" }, { status: 404 });
    }

    const response: SchemaDetail = {
      ...schemaObj,
      virtualFks: (
        await Promise.all(
          (await listVirtualFksForConnection(conn.connectionId)).filter(bothEndsReadable(readable)).map(async (v) => {
            const from = await getConnection(v.fromConnection);
            const to = await getConnection(v.toConnection);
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
        )
      ).flat(),
      tableOverrides: await listTableOverridesForConnection(conn.connectionId),
      columnOverrides: await listColumnOverridesForConnection(conn.connectionId),
    };
    return ok(response);
  } catch (e) {
    return fail(e);
  }
}
