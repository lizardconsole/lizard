"use client";

import { useQuery, keepPreviousData } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";
import { CALENDAR_DAY_DISPLAY_LIMIT, type CalendarCursor } from "./table-views";
import type { ViewType } from "./view-types";
import type { FkLabels } from "@/lib/types";
import type { RawQueryParams } from "@/lib/query-string";
import type { FilterCondition, Combinator } from "@/lib/data/filters";

export interface GroupedListResponse {
  rows: Record<string, unknown>[];
  groupCounts: Record<string, number>;
  fkLabels: FkLabels;
}

function monthStart(y: number, m: number): string {
  const year = y + Math.floor(m / 12);
  const month = ((m % 12) + 12) % 12;
  return `${year}-${String(month + 1).padStart(2, "0")}-01 00:00:00`;
}

const KANBAN_PER_GROUP = 25;
const CALENDAR_PER_GROUP = CALENDAR_DAY_DISPLAY_LIMIT;
const KANBAN_MAX_GROUPS = 20;
const CALENDAR_MAX_GROUPS = 40;

export interface GroupedRowsArgs {
  connection: string;
  schema: string | undefined;
  table: string;
  viewType: ViewType;
  groupBy: string | undefined;
  dateField: string | undefined;
  calendarCursor: CalendarCursor;
  sort: string | undefined;
  sortDir: "asc" | "desc" | undefined;
  filters: FilterCondition[];
  combinator: Combinator;
  search: string;
  enabled: boolean;
}

export function useGroupedRows(args: GroupedRowsArgs) {
  const isKanban = args.viewType === "kanban";
  const isCalendar = args.viewType === "calendar";
  const groupField = isKanban ? args.groupBy : isCalendar ? args.dateField : undefined;
  const groupKind: "value" | "day" = isCalendar ? "day" : "value";
  const perGroup = isCalendar ? CALENDAR_PER_GROUP : KANBAN_PER_GROUP;
  const maxGroups = isCalendar ? CALENDAR_MAX_GROUPS : KANBAN_MAX_GROUPS;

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
      const qs: RawQueryParams = {
        groupBy: groupField!,
        groupKind,
        perGroup: String(perGroup),
        maxGroups: String(maxGroups),
      };
      if (args.sort) {
        qs.sort = args.sort;
        qs.sortDir = args.sortDir ?? "asc";
      }
      if (args.filters.length) {
        qs.filters = JSON.stringify(args.filters);
        qs.combinator = args.combinator;
      }
      if (dateRange) {
        qs.dateRangeColumn = dateRange.column;
        qs.dateRangeGte = dateRange.gte;
        qs.dateRangeLt = dateRange.lt;
      }
      if (args.search) qs.search = args.search;
      return request<GroupedListResponse>(
        dataApiUrl({
          connection: args.connection,
          table: args.table,
          schema: args.schema,
          params: qs,
        }),
        { signal },
      );
    },
    placeholderData: keepPreviousData,
    enabled: args.enabled && !!groupField && (isKanban || isCalendar),
  });
}
