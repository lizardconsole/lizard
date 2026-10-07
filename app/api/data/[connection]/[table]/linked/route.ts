import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { listLinkedRows } from "@/app/api/data/crud";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = ParamsProps<ConnectionTableParams>;

const getQuery = createSearchParams({
  schema: z.string().optional(),
  selfFkColumn: z.string().default(""),
  otherFkColumn: z.string().default(""),
  otherSchema: z.string().optional(),
  otherTable: z.string().default(""),
  selfValue: z.string().default(""),
});

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const query = getQuery(req);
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
