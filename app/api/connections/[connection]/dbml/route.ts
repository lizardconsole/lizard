import type { ConnectionParams, ParamsProps } from "@/lib/types/route";
import { fail } from "@/lib/api";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { CrudError } from "@/lib/errors";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { DBML_MEDIA_TYPE, connectionSchemaDBML } from "@/lib/introspect/dbml";
import { getConnection, listVirtualFksForConnection } from "@/lib/metadata/store";

export async function GET(_req: Request, { params }: ParamsProps<ConnectionParams>) {
  try {
    const user = await permission();
    const { connection } = await params;
    const conn = await getConnection(decodeURIComponent(connection));
    if (!conn || conn.disabled) throw new CrudError("Connection not found", 404);
    const readable = await readableConnectionIds(user);
    if (readable !== "all" && !readable.has(conn.id)) throw new CrudError("Access denied", 403);

    const catalog = await getConnectionCatalog(conn);
    if (catalog.error) throw new CrudError(catalog.error, 502);
    const virtualFks = (await listVirtualFksForConnection(conn.id)).filter(
      (v) => v.fromConnection === conn.id && v.toConnection === conn.id,
    );

    return new Response(connectionSchemaDBML(catalog, virtualFks), {
      headers: {
        "Content-Type": `${DBML_MEDIA_TYPE}; charset=utf-8`,
        "Content-Disposition": `attachment; filename="${conn.name}.dbml"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return fail(e);
  }
}
