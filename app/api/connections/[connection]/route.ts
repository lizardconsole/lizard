import { ok, fail } from "@/lib/api";
import { getConnectionOption } from "@/lib/metadata/store";
import { requireUser } from "@/lib/auth/session";
import { canRead, canWrite } from "@/lib/auth/store";
import { toConnectionOption } from "@/lib/metadata/connection-option";
import { NextResponse } from "next/server";

// One connection, keyed the same way /api/catalog/[connection] and
// /api/data/[connection] are: by id or by name. Callers mostly pass a name,
// because that is what the URLs carry (/browse/[connection]) and what
// cross-database SQL aliases on.
//
// Deliberately not "fetch the list and search it": the list is bounded, so
// that would resolve connections inside the current page and silently fail
// for whichever ones sort past it.
export async function GET(_req: Request, { params }: { params: Promise<{ connection: string }> }) {
  try {
    const user = await requireUser();
    const { connection } = await params;
    const conn = getConnectionOption(decodeURIComponent(connection));
    // One response for "no such connection" and "not yours": a 404 that
    // varied would let anyone probe which connection names exist.
    if (!conn || !canRead(user, conn.id)) {
      return NextResponse.json({ error: "Connection not found" }, { status: 404 });
    }
    return ok(toConnectionOption(conn, canWrite(user, conn.id)));
  } catch (e) {
    return fail(e);
  }
}
