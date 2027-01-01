import { z } from "zod";
import { handler, createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { getCatalog } from "@/lib/introspect/catalog";
import { DBML_MEDIA_TYPE } from "@/lib/introspect/dbml";
import { searchTableOrColumn } from "@/app/api/ai/tools/search-table-or-column";

const queries = createSearchParams({
  query: z.array(z.string()).min(1),
  connection: z.array(z.string()).min(1),
});

export const GET = handler(queries, async function GET(req, qs) {
  await permission.connections(qs.connection);
  const catalog = await getCatalog({ connections: qs.connection, signal: req.signal });
  const { format, text } = await searchTableOrColumn(catalog, qs.query, { connections: qs.connection });
  return { format, mediaType: format === "dbml" ? DBML_MEDIA_TYPE : "text/plain", result: text.split("\n") };
});
