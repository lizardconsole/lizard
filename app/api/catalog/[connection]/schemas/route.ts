import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { getConnection } from "@/lib/metadata/store";
import { listSchemaNames } from "@/lib/introspect/catalog";
import { NextResponse } from "next/server";

export async function GET(_req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await permission();
    const { connection } = await params;
    const conn = await getConnection(connection);
    if (!conn || conn.disabled) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    const readable = await readableConnectionIds(user);
    if (readable !== "all" && !readable.has(conn.id)) {
      return NextResponse.json({ error: "Access denied" }, { status: 403 });
    }
    const schemas: string[] = await listSchemaNames(conn);
    return ok(schemas);
  } catch (e) {
    return fail(e);
  }
}
