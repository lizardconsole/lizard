import type { Actor } from "@/lib/auth/actor";
import type { Combinator, FilterCondition } from "@/lib/data/filters";

export interface QueryOptions {
  signal: AbortSignal;
}

export interface BrowseOptions extends QueryOptions {
  actor?: Actor | undefined;
}

export interface WriteOptions extends QueryOptions {
  actor?: string;
}

export interface UpdateRowOptions extends WriteOptions {
  expectedUpdatedAt?: string;
}

export type RowShape = "rows" | "documents";

export interface ListParams {
  connection: string;
  schema: string | null;
  table: string;
  page: number;
  pageSize: number;
  sort?: string;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  search?: string;
  columns?: string[];
  shape?: RowShape;
}

export interface GroupedDateRange {
  column: string;
  gte: string;
  lt: string;
}

export interface GroupedListParams {
  connection: string;
  schema: string | null;
  table: string;
  groupBy: string;
  groupKind: "value" | "day";
  perGroup: number;
  maxGroups?: number;
  sort?: string;
  sortDir?: "asc" | "desc";
  filters?: FilterCondition[];
  combinator?: Combinator;
  dateRange?: GroupedDateRange;
  search?: string;
}

export interface ExportSpec {
  connection: string;
  schema: string | null;
  table: string;
  format: "csv" | "json";
  rowLimit?: number;
  columns: string[];
  labelColumns: string[];
  filters?: FilterCondition[];
  combinator?: Combinator;
  sort?: string;
  sortDir?: "asc" | "desc";
  search?: string;
}
