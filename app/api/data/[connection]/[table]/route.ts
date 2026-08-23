import { z } from "zod";
import { ok, fail, createSearchParams } from "@/lib/api";
import { listRows, listGroupedRows, createRow } from "@/app/api/data/crud";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { requireConnectionAccess } from "@/lib/auth/session";

type Params = {
  params: Promise<{ connection: string; table: string }>;
};

const getQuery = createSearchParams({
  schema: z.string().optional(),
  filters: z.string().optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional().catch(undefined),
  combinator: z.enum(["and", "or"]).catch("and"),
  search: z.string().optional(),
  columns: z.array(z.string()).default([]),
  groupBy: z.string().optional(),
  groupKind: z.string().optional(),
  perGroup: z.coerce.number().catch(50),
  maxGroups: z.coerce.number().catch(50),
  page: z.coerce.number().catch(0),
  pageSize: z.coerce.number().catch(50),
  // Calendar's visible-month scope — kept out of `filters`/`combinator` so it
  // stays AND'd regardless of the user's own filter combinator. See
  // listGroupedRows's dateRangeClause.
  dateRangeColumn: z.string().optional(),
  dateRangeGte: z.string().optional(),
  dateRangeLt: z.string().optional(),
});

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await requireConnectionAccess(connection, "read");
    const query = getQuery(new URL(req.url));
    const filters: FilterCondition[] = query.filters ? JSON.parse(query.filters) : [];
    const combinator: Combinator = query.combinator;
    const dateRange =
      query.dateRangeColumn && query.dateRangeGte && query.dateRangeLt
        ? { column: query.dateRangeColumn, gte: query.dateRangeGte, lt: query.dateRangeLt }
        : undefined;

    if (query.groupBy) {
      const result = await listGroupedRows(
        {
          connection,
          schema: query.schema,
          table,
          groupBy: query.groupBy,
          groupKind: query.groupKind === "day" ? "day" : "value",
          perGroup: query.perGroup,
          maxGroups: query.maxGroups,
          sort: query.sort,
          sortDir: query.sortDir,
          filters,
          combinator,
          dateRange,
          search: query.search,
        },
        { signal: req.signal },
      );
      return ok(result);
    }

    const result = await listRows(
      {
        connection,
        schema: query.schema,
        table,
        page: query.page,
        pageSize: query.pageSize,
        sort: query.sort,
        sortDir: query.sortDir,
        filters,
        combinator,
        search: query.search,
        columns: query.columns,
      },
      { signal: req.signal },
    );
    return ok(result);
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    const user = await requireConnectionAccess(connection, "write");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const data = await req.json();
    const row = await createRow(connection, schema, table, data, { signal: req.signal, actor: user.id });
    return ok({ row }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
