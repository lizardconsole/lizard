import type { Catalog, ConnectionCatalog } from "@/lib/types";
import { catalogToDBML, schema2prompt, estimateDBMLChars, subgraphToDBML } from "@/lib/introspect/dbml";
import { qualifiedName } from "@/lib/utils";
import { LLM_SKELETON_CHAR_BUDGET } from "@/config";
import { lines } from "@/lib/str";
import { catalogConnectionNameResolver, scopedTables } from "./catalog-text";
import type { OverviewCovers } from "./tools/describe-table";
import { findRelevantTableSubgraph } from "@/lib/introspect/relevance";

export interface Skeleton {
  text: string;
  complete: boolean;
  coveredTables: Set<string>;
  tableIndex?: string | undefined;
}

export interface BuildSkeletonArgs {
  catalog: Catalog;
  scope?: string[] | undefined;
  budget?: number | undefined;
  question?: string | undefined;
  resolveConnectionName?: ((id: string) => string) | undefined;
}

type NameResolver = (id: string) => string;

export interface SkeletonCoversArgs {
  skeleton: Skeleton;
  catalog?: Catalog | undefined;
}

interface TableKeySource {
  connectionName: string;
  schema: string | null;
  name: string;
}

const NAME_LIST_SHARE = 0.25;

export function skeletonDetail(skeleton: Skeleton): "complete" | "partial" {
  return skeleton.complete ? "complete" : "partial";
}

export function skeletonCovers({ skeleton }: SkeletonCoversArgs): OverviewCovers | undefined {
  const covered = skeleton.coveredTables;
  if (covered.size === 0) return undefined;
  return function covers(ref) {
    return (
      covered.has(qualifiedName(ref.connection, ref.schema, ref.table)) ||
      covered.has(qualifiedName(ref.schema, ref.table)) ||
      covered.has(ref.table)
    );
  };
}

export function buildSkeleton(args: BuildSkeletonArgs): Skeleton {
  const { catalog, scope, budget = LLM_SKELETON_CHAR_BUDGET, question } = args;
  const resolve = args.resolveConnectionName ?? catalogConnectionNameResolver(catalog);

  if (question?.trim()) {
    const pruned = buildPrunedDBML(catalog, scope, question, budget, resolve);
    if (pruned) return pruned;
  }

  return buildFullDBML(catalog, scope, budget, resolve) ?? buildBudgetedDBML(catalog, scope, budget, resolve);
}

function collectTableKeys(tables: TableKeySource[]): Set<string> {
  const keys = new Set<string>();
  for (const t of tables) {
    keys.add(qualifiedName(t.connectionName, t.schema, t.name));
    keys.add(qualifiedName(t.schema, t.name));
    keys.add(t.name);
  }
  return keys;
}

function tableLabel(scope: string[] | undefined, conn: ConnectionCatalog, schema: string | null, name: string): string {
  const local = qualifiedName(schema, name);
  return scope?.length === 1 && scope[0] === conn.connectionName ? local : `${conn.connectionName}.${local}`;
}

function buildPrunedDBML(
  catalog: Catalog,
  scope: string[] | undefined,
  question: string,
  budget: number,
  resolve: NameResolver,
): Skeleton | null {
  const subgraph = findRelevantTableSubgraph(catalog, question, scope);
  if (!subgraph.isPruned || subgraph.subgraphTables.length === 0) return null;

  const text = subgraphToDBML(catalog, {
    scope,
    resolveConnectionName: resolve,
    subgraphTableKeys: subgraph.subgraphTableKeys,
  });
  const allNames = [...scopedTables(catalog, scope)].map(({ conn, table }) => tableLabel(scope, conn, table.schema, table.name));
  const tableIndex = `// Tables in scope (full definitions below only for the most relevant): ${cappedNames(allNames, budget * NAME_LIST_SHARE).join(", ")}`;
  if (schema2prompt(lines.dual(tableIndex, text)).length > budget) return null;

  const coveredTables = collectTableKeys(
    subgraph.subgraphTables.map((t) => ({ connectionName: t.conn.connectionName, schema: t.table.schema, name: t.table.name })),
  );
  return { text, complete: false, coveredTables, tableIndex };
}

function buildFullDBML(catalog: Catalog, scope: string[] | undefined, budget: number, resolve: NameResolver): Skeleton | null {
  const tables = [...scopedTables(catalog, scope)];
  if (estimateDBMLChars(tables.map((t) => t.table)) > budget) return null;
  const text = catalogToDBML(catalog, { scope, resolveConnectionName: resolve });
  if (schema2prompt(text).length > budget) return null;
  const coveredTables = collectTableKeys(
    tables.map((t) => ({ connectionName: t.conn.connectionName, schema: t.table.schema, name: t.table.name })),
  );
  return { text, complete: true, coveredTables };
}

function cappedNames(names: string[], budget: number): string[] {
  const kept: string[] = [];
  let size = 0;
  for (const name of names) {
    size += name.length + 2;
    if (size > budget) {
      kept.push(`… and ${names.length - kept.length} more`);
      return kept;
    }
    kept.push(name);
  }
  return kept;
}

function buildBudgetedDBML(catalog: Catalog, scope: string[] | undefined, budget: number, resolve: NameResolver): Skeleton {
  const tableBudget = budget * (1 - NAME_LIST_SHARE);
  const shownKeys = new Set<string>();
  const shown: TableKeySource[] = [];
  const hidden: string[] = [];
  let used = 0;
  for (const { conn, table } of scopedTables(catalog, scope)) {
    const size = estimateDBMLChars([table]);
    if (used + size <= tableBudget) {
      used += size;
      shownKeys.add(qualifiedName(conn.connectionName, table.schema, table.name));
      shown.push({ connectionName: conn.connectionName, schema: table.schema, name: table.name });
    } else {
      hidden.push(tableLabel(scope, conn, table.schema, table.name));
    }
  }

  const text = subgraphToDBML(catalog, {
    scope,
    resolveConnectionName: resolve,
    subgraphTableKeys: shownKeys,
    otherTableNames: cappedNames(hidden, budget - used),
  });
  return { text, complete: hidden.length === 0, coveredTables: collectTableKeys(shown) };
}
