import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { createSearchParams } from "@/lib/handler";
import { listRows, listGroupedRows, createRow, type ListParams, type GroupedListParams } from "@/app/api/data/crud";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { permission } from "@/lib/auth/permission";
import { DEFAULT_PAGE_SIZE } from "@/config";

type Params = ParamsProps<ConnectionTableParams>;

const getQuery = createSearchParams({
  schema: z.string().optional(),
  filters: z.string().optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional().catch(undefined),
  combinator: z.enum(["and", "or"]).catch("and"),
  search: z.string().optional(),
  columns: z.array(z.string()).default([]),
  shape: z.enum(["rows", "documents"]).catch("rows"),
  groupBy: z.string().optional(),
  groupKind: z.string().optional(),
  perGroup: z.coerce.number().catch(DEFAULT_PAGE_SIZE),
  maxGroups: z.coerce.number().catch(50),
  page: z.coerce.number().catch(0),
  pageSize: z.coerce.number().catch(DEFAULT_PAGE_SIZE),
  dateRangeColumn: z.string().optional(),
  dateRangeGte: z.string().optional(),
  dateRangeLt: z.string().optional(),
});

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    await permission.connection(connection, "read");
    const query = getQuery(req);
    const filters: FilterCondition[] = query.filters ? JSON.parse(query.filters) : [];
    const combinator: Combinator = query.combinator;

    const sorting: Pick<ListParams, "sort" | "sortDir" | "search"> = {};
    if (query.sort !== undefined) sorting.sort = query.sort;
    if (query.sortDir !== undefined) sorting.sortDir = query.sortDir;
    if (query.search !== undefined) sorting.search = query.search;

    if (query.groupBy) {
      const grouped: GroupedListParams = {
        connection,
        schema: query.schema,
        table,
        groupBy: query.groupBy,
        groupKind: query.groupKind === "day" ? "day" : "value",
        perGroup: query.perGroup,
        maxGroups: query.maxGroups,
        filters,
        combinator,
        ...sorting,
      };
      if (query.dateRangeColumn && query.dateRangeGte && query.dateRangeLt) {
        grouped.dateRange = { column: query.dateRangeColumn, gte: query.dateRangeGte, lt: query.dateRangeLt };
      }
      return ok(await listGroupedRows(grouped, { signal: req.signal }));
    }

    const result = await listRows(
      {
        connection,
        schema: query.schema,
        table,
        page: query.page,
        pageSize: query.pageSize,
        filters,
        combinator,
        columns: query.columns,
        shape: query.shape,
        ...sorting,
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
    const user = await permission.connection(connection, "write");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const data = await req.json();
    const row = await createRow(connection, schema, table, data, { signal: req.signal, actor: user.id });
    return ok({ row }, { status: 201 });
  } catch (e) {
    return fail(e);
  }
}
