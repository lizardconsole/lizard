import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { ok, fail } from "@/lib/api";
import { getConnectionOption } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";
import { canRead, canWrite } from "@/lib/auth/store";
import { toConnectionOption } from "@/lib/metadata/connection-option";
import { NextResponse } from "next/server";

export async function GET(_req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await requireUser();
    const { connection } = await params;
    const conn = await getConnectionOption(decodeURIComponent(connection));
    if (!conn || !(await canRead(user, conn.id))) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    return ok(toConnectionOption(conn, await canWrite(user, conn.id)));
  } catch (e) {
    return fail(e);
  }
}
