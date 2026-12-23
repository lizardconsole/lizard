import { z } from "zod";
import { listLinkedRows } from "@/app/api/data/crud";
import { createParams, createSearchParams, handler } from "@/lib/handler";
import { permission } from "@/lib/auth/permission";

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
  selfFkColumn: z.string().min(1),
  otherFkColumn: z.string().min(1),
  otherSchema: z.string().nullable().default(null),
  otherTable: z.string().min(1),
  selfValue: z.string().default(""),
});

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const GET = handler(getQuery, getRouteParams, async function GET(req, query, { connection, table }) {
  await permission.connection(connection, "read");
  const { rows, total } = await listLinkedRows(
    connection,
    query.schema,
    table,
    query.selfFkColumn,
    query.otherFkColumn,
    query.otherSchema,
    query.otherTable,
    query.selfValue,
    { signal: req.signal },
  );
  return { rows, total };
});
