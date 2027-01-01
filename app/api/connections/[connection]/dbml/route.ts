import { z } from "zod";
import { abort, createParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { readableConnectionIds } from "@/lib/auth/store";
import { getConnection } from "@/lib/metadata/store";
import { getCatalog } from "@/lib/introspect/catalog";
import { DBML_MEDIA_TYPE, connectionSchemaDBML } from "@/lib/introspect/dbml";

const getRouteParams = createParams({ connection: z.string() });

export const GET = handler(getRouteParams, async function GET(req, { connection }) {
  const user = await permission();
  const conn = await getConnection(decodeURIComponent(connection));
  if (!conn || conn.disabled) abort.notFound("Connection not found");
  const readable = await readableConnectionIds(user);
  if (readable !== "all" && !readable.has(conn.id)) abort.forbidden("Access denied");

  const { connections, virtualFks } = await getCatalog({ connections: [conn.id], signal: req.signal });
  const [catalog] = connections;
  if (!catalog) abort.notFound("Connection not found");
  if (catalog.error) abort({ error: catalog.error }, 502);
  const ownFks = virtualFks.filter((v) => v.fromConnection === conn.id && v.toConnection === conn.id);

  return new Response(connectionSchemaDBML(catalog, ownFks), {
    headers: {
      "Content-Type": `${DBML_MEDIA_TYPE}; charset=utf-8`,
      "Content-Disposition": `attachment; filename="${conn.name}.dbml"`,
      "Cache-Control": "no-store",
    },
  });
});
