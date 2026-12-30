import { z } from "zod";
import { ok } from "@/lib/api";
import { createBody, createParams, createSearchParams, handler } from "@/lib/handler";
import { listRows, listGroupedRows, createRow } from "@/app/api/data/crud";
import type { BrowseOptions, GroupedListParams, ListParams } from "@/app/api/data/types";
import { actorOf } from "@/lib/auth/actor";
import type { FilterCondition, Combinator } from "@/lib/data/filters";
import { permission } from "@/lib/auth/permission";
import { DEFAULT_PAGE_SIZE } from "@/config";

const getQuery = createSearchParams({
  schema: z.string().nullable().default(null),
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

const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const GET = handler(getQuery, getRouteParams, async function GET(req, query, { connection, table }) {
  const user = await permission.connection(connection, "read");
  const options: BrowseOptions = { signal: req.signal, actor: actorOf(user) };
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
    return await listGroupedRows(grouped, options);
  }

  return await listRows(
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
    options,
  );
});

const getSchemaQuery = createSearchParams({ schema: z.string().nullable().default(null) });
const getRowBody = createBody(z.record(z.string(), z.unknown()));

export const POST = handler(getSchemaQuery, getRowBody, getRouteParams, async function POST(req, { schema }, data, { connection, table }) {
  const user = await permission.connection(connection, "write");
  const row = await createRow(connection, schema, table, data, { signal: req.signal, actor: user.id });
  return ok({ row }, { status: 201 });
});
