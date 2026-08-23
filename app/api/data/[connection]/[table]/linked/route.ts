import { z } from "zod";
import { listLinkedRows } from "@/app/api/data/crud";
import { ok, fail, createSearchParams } from "@/lib/api";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = {
  params: Promise<{ connection: string; table: string }>;
};

const getQuery = createSearchParams({
  schema: z.string().optional(),
  selfFkColumn: z.string().default(""),
  otherFkColumn: z.string().default(""),
  otherSchema: z.string().optional(),
  otherTable: z.string().default(""),
  selfValue: z.string().default(""),
});

// Phase 8.5 — M2M linked records. [schema]/[table] here is the JUNCTION
// table; query params describe both FK columns and the other side.
export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const query = getQuery(new URL(req.url));
    if (!query.selfFkColumn || !query.otherFkColumn || !query.otherTable) {
      return fail(new Error("selfFkColumn, otherFkColumn and otherTable are required"));
    }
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
    return ok({ rows, total });
  } catch (e) {
    return fail(e);
  }
}
