import type { ColumnInfo, TableInfo } from "@/lib/types";
import { NUMERIC_UDTS, TEXT_UDTS } from "@/lib/introspect/heuristics";
import type { Dialect } from "@/app/api/database/driver";
import { escapeLike } from "@/lib/data/filters";
import { isMongoId } from "@/lib/utils";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const INT_RE = /^\d+$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export type MatchMode = "exact" | "wordstart";

export interface MatchColumn {
  col: ColumnInfo;
  mode: MatchMode;
}

export interface MatchTarget {
  columns: MatchColumn[];
}

export type EnumSets = Map<string, Set<string>>;

export function buildEnumSets(table: TableInfo): EnumSets {
  const sets: EnumSets = new Map();
  for (const c of table.columns) {
    if (c.enumValues?.length) sets.set(c.name, new Set(c.enumValues));
  }
  return sets;
}

function isCastCompatible(udtName: string, term: string): boolean {
  if (NUMERIC_UDTS.has(udtName)) return INT_RE.test(term);
  if (udtName === "uuid") return UUID_RE.test(term);
  if (udtName === "objectid") return isMongoId(term);
  return true;
}

function isEnumMatch(col: ColumnInfo, term: string, enumSets?: EnumSets): boolean {
  const set = enumSets?.get(col.name) ?? (col.enumValues?.length ? new Set(col.enumValues) : undefined);
  return !!set?.has(term);
}

export function matchTargetFor(
  table: TableInfo,
  term: string,
  pkColumnNames: string[],
  enumSets?: EnumSets,
): MatchTarget {
  const indexed = new Set(table.indexedColumns);
  const pk = new Set(pkColumnNames);

  let shapeColumns: ColumnInfo[];
  let defaultMode: MatchMode;
  if (UUID_RE.test(term)) {
    shapeColumns = table.columns.filter((c) => c.udtName === "uuid" && indexed.has(c.name));
    defaultMode = "exact";
  } else if (INT_RE.test(term)) {
    shapeColumns = table.columns.filter((c) => indexed.has(c.name) && NUMERIC_UDTS.has(c.udtName));
    defaultMode = "exact";
  } else {
    const emailColumns = table.columns.filter((c) => /email/i.test(c.name) && indexed.has(c.name));
    if (EMAIL_RE.test(term) && emailColumns.length > 0) {
      shapeColumns = emailColumns;
    } else {
      shapeColumns = table.columns.filter(
        (c) =>
          indexed.has(c.name) &&
          (TEXT_UDTS.has(c.udtName) || !!c.enumValues?.length) &&
          (!c.enumValues?.length || isEnumMatch(c, term, enumSets)),
      );
    }
    defaultMode = "wordstart";
  }

  if (isMongoId(term)) {
    const objectIdColumns = table.columns.filter(
      (c) => c.udtName === "objectid" && indexed.has(c.name) && !shapeColumns.includes(c),
    );
    shapeColumns = [...objectIdColumns, ...shapeColumns];
  }

  const columns = shapeColumns.map((c) => {
    const exact =
      defaultMode === "exact" ||
      c.udtName === "objectid" ||
      (pk.has(c.name) && isCastCompatible(c.udtName, term)) ||
      (!!c.enumValues?.length && isEnumMatch(c, term, enumSets));
    return { col: c, mode: exact ? ("exact" as const) : ("wordstart" as const) };
  });
  return { columns };
}

export function buildMatchClause(target: MatchTarget, term: string, values: unknown[], dialect: Dialect): string {
  const push = (v: unknown) => {
    values.push(v);
    return dialect.placeholder(values.length);
  };
  const escaped = escapeLike(term, dialect.likeEscapeChar);
  const parts = target.columns.map(({ col, mode }) => {
    if (mode === "exact") {
      const bound = push(term);
      const rhs = TEXT_UDTS.has(col.udtName) ? bound : dialect.cast(bound, col.udtName, col.enumSchema);
      return `${dialect.quoteIdent(col.name)} = ${rhs}`;
    }
    const c = dialect.quoteIdent(col.name);
    const startsField = dialect.caseInsensitiveLike(c, push(`${escaped}%`));
    const startsWord = dialect.caseInsensitiveLike(c, push(`% ${escaped}%`));
    return `(${startsField} OR ${startsWord})`;
  });
  return `(${parts.join(" OR ")})`;
}

export function matchesTerm(value: string, term: string, mode: MatchMode): boolean {
  if (mode === "exact") return value === term;
  const v = value.toLowerCase();
  const t = term.toLowerCase();
  return v.startsWith(t) || v.includes(` ${t}`);
}
