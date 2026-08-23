"use client";

// Kanban/Calendar used to render whatever page the Table view had already
// fetched, bucketed client-side. With one global LIMIT, a group (kanban
// column / calendar day) bigger than the page size crowded every other group
// out of the fetch entirely. This hook instead asks the server for a fair
// top-N per distinct group value (or per day) — see listGroupedRows in
// app/api/data/crud.ts. Calendar additionally scopes the query to the visible
// month; without that, grouping by day across the table's whole history
// would fetch perGroup rows for every day that ever occurred.
import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { dataApiUrl } from "./data-api";
import { CALENDAR_DAY_DISPLAY_LIMIT, type CalendarCursor } from "./table-views";
import type { ViewType } from "./view-types";
import type { FkLabels } from "@/lib/types";
import type { FilterCondition, Combinator } from "@/lib/data/filters";

export interface GroupedListResponse {
  rows: Record<string, unknown>[];
  groupCounts: Record<string, number>;
  fkLabels: FkLabels;
}

// First-of-month as a plain "YYYY-MM-DD 00:00:00" string, matching
// lib/day-bounds.ts's zoneless whole-day bounds. Built from pure calendar
// arithmetic (`m` is 0-indexed and may be given as -1/12 to reach the
// adjacent month) rather than `new Date(...).toISOString()`, which would
// convert through the browser's local timezone and silently drop rows near
// the first/last day of the month for any non-UTC viewer — the exact
// zone-leak lib/timezone.ts's file comment warns every other call site to
// avoid.
function monthStart(y: number, m: number): string {
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, "0")}-01 00:00:00`;
}

const KANBAN_PER_GROUP = 25;
// Calendar only ever shows CALENDAR_DAY_DISPLAY_LIMIT chips per day (plus a
// "+N more" built from the server's exact groupCounts) — no point fetching
// more rows than that per day.
const CALENDAR_PER_GROUP = CALENDAR_DAY_DISPLAY_LIMIT;
const KANBAN_MAX_GROUPS = 20;
const CALENDAR_MAX_GROUPS = 40;

export function useGroupedRows(args: {
  connection: string;
  schema: string | undefined;
  table: string;
  viewType: ViewType;
  groupBy: string | undefined; // active kanban group column
  dateField: string | undefined; // active calendar date column
  calendarCursor: CalendarCursor;
  sort?: string;
  sortDir?: "asc" | "desc";
  filters: FilterCondition[];
  combinator: Combinator;
  search: string;
  enabled: boolean;
}) {
  const isKanban = args.viewType === "kanban";
  const isCalendar = args.viewType === "calendar";
  const groupField = isKanban ? args.groupBy : isCalendar ? args.dateField : undefined;
  const groupKind: "value" | "day" = isCalendar ? "day" : "value";
  const perGroup = isCalendar ? CALENDAR_PER_GROUP : KANBAN_PER_GROUP;
  const maxGroups = isCalendar ? CALENDAR_MAX_GROUPS : KANBAN_MAX_GROUPS;

  // Kept separate from args.filters/args.combinator (not merged into one
  // array) so the visible-month bound stays AND'd on the server regardless
  // of the user's own filter combinator — see listGroupedRows's
  // dateRangeClause.
  const dateRange =
    isCalendar && args.dateField
      ? {
          column: args.dateField,
          gte: monthStart(args.calendarCursor.y, args.calendarCursor.m),
          lt: monthStart(args.calendarCursor.y, args.calendarCursor.m + 1),
        }
      : undefined;

  return useQuery<GroupedListResponse>({
    queryKey: [
      "grouped-rows",
      args.connection,
      args.schema,
      args.table,
      groupField,
      groupKind,
      perGroup,
      maxGroups,
      args.sort,
      args.sortDir,
      args.filters,
      args.combinator,
      dateRange,
      args.search,
    ],
    queryFn: async ({ signal }) => {
      const qs = new URLSearchParams({
        groupBy: groupField!,
        groupKind,
        perGroup: String(perGroup),
        maxGroups: String(maxGroups),
        ...(args.sort ? { sort: args.sort, sortDir: args.sortDir ?? "asc" } : {}),
        ...(args.filters.length ? { filters: JSON.stringify(args.filters), combinator: args.combinator } : {}),
        ...(dateRange
          ? { dateRangeColumn: dateRange.column, dateRangeGte: dateRange.gte, dateRangeLt: dateRange.lt }
          : {}),
        ...(args.search ? { search: args.search } : {}),
      });
      const res = await fetch(
        dataApiUrl({
          connection: args.connection,
          table: args.table,
          schema: args.schema,
          params: Object.fromEntries(qs),
        }),
        { signal },
      );
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to load rows");
      return body;
    },
    placeholderData: keepPreviousData,
    enabled: args.enabled && !!groupField && (isKanban || isCalendar),
  });
}
