import { z } from "zod";
import { handler, createSearchParams } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";
import { getCatalog } from "@/lib/introspect/catalog";
import { describeTable } from "@/app/api/ai/tools/describe-table";

const getQuery = createSearchParams({
  connection: z.array(z.string()).min(1),
  schema: z.string().nullable().default(null),
  table: z.string().min(1),
});

export const GET = handler(getQuery, async function GET(req, qs) {
  const { schema, table } = qs;
  await permission.connections(qs.connection);
  const catalog = await getCatalog({ connections: qs.connection, signal: req.signal });
  return { result: describeTable(catalog, [{ connection: qs.connection[0] ?? "", schema, table }]).split("\n") };
});
