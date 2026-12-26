import { z } from "zod";
import { abort, createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { getConnection, listVirtualFksForConnection } from "@/lib/metadata/store";
import { getConnectionCatalog } from "@/lib/introspect/catalog";
import { DBML_MEDIA_TYPE, connectionSchemaDBML } from "@/lib/introspect/dbml";

const getRouteParams = createParams({ connection: z.string() });

export const GET = handler(getRouteParams, async function GET(_req, { connection }) {
  const user = await permission();
  const conn = await getConnection(decodeURIComponent(connection));
  if (!conn || conn.disabled) abort.notFound("Connection not found");
  const readable = await readableConnectionIds(user);
  if (readable !== "all" && !readable.has(conn.id)) abort.forbidden("Access denied");

  const catalog = await getConnectionCatalog(conn);
  if (catalog.error) abort({ error: catalog.error }, 502);
  const virtualFks = (await listVirtualFksForConnection(conn.id)).filter((v) => v.fromConnection === conn.id && v.toConnection === conn.id);

  return new Response(connectionSchemaDBML(catalog, virtualFks), {
    headers: {
      "Content-Type": `${DBML_MEDIA_TYPE}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${conn.name}.dbml"`,
      "Cache-Control": "no-store",
    },
  });
});
