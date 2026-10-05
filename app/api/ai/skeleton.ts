import type { Catalog } from "@/lib/types";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import { catalogToDbml, estimateDbmlChars, subgraphToDbml } from "@/lib/introspect/dbml";
import { AI_SKELETON_CHAR_BUDGET } from "@/config";
import { catalogConnectionNameResolver, formatColumn, inScope, tableHeader } from "./catalog-text";
import type { OverviewCovers } from "./tools/describe-table";
import { findRelevantTableSubgraph } from "@/lib/introspect/relevance";

export type SkeletonDetail = "dbml" | "columns" | "names" | "tables";

export interface Skeleton {
  text: string;
  detail: SkeletonDetail;
  truncated: boolean;
  coveredTables?: Set<string> | undefined;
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

export const TIERS: SkeletonDetail[] = ["dbml", "columns", "names", "tables"];
const TRUNCATION_MARKER = "… (listing truncated — more tables exist than are shown)";

export function skeletonCovers(args: SkeletonCoversArgs): OverviewCovers | undefined {
  const { skeleton } = args;
  if (skeleton.detail !== "dbml" || skeleton.truncated || !skeleton.coveredTables) return undefined;
  const covered = skeleton.coveredTables;
  return function covers(ref) {
    return (
      covered.has(`${ref.connection}.${ref.schema}.${ref.table}`) || covered.has(`${ref.schema}.${ref.table}`) || covered.has(ref.table)
    );
  };
}

export function buildSkeleton(args: BuildSkeletonArgs): Skeleton {
  const { catalog, scope, budget = AI_SKELETON_CHAR_BUDGET, question } = args;
  const resolve = args.resolveConnectionName ?? catalogConnectionNameResolver(catalog);

  if (question?.trim()) {
    const pruned = buildPrunedDbml(catalog, scope, question, budget, resolve);
    if (pruned) return pruned;
  }

  return buildTieredSkeleton(catalog, scope, budget, resolve);
}

interface TableKeySource {
  connectionName: string;
  schema: string;
  name: string;
}

function collectTableKeys(tables: TableKeySource[]): Set<string> {
  const keys = new Set<string>();
  for (const t of tables) {
    keys.add(`${t.connectionName}.${t.schema}.${t.name}`);
    keys.add(`${t.schema}.${t.name}`);
    keys.add(t.name);
  }
  return keys;
}

function buildPrunedDbml(
  catalog: Catalog,
  scope: string[] | undefined,
  question: string,
  budget: number,
  resolve: NameResolver,
): Skeleton | null {
  const subgraph = findRelevantTableSubgraph(catalog, question, scope);
  if (!subgraph.isPruned || subgraph.subgraphTables.length === 0) return null;

  const isSingleConn = scope?.length === 1;
  const otherTableNames = subgraph.otherTables.map((t) =>
    isSingleConn && scope[0] === t.conn.connectionName
      ? `${t.table.schema}.${t.table.name}`
      : `${t.conn.connectionName}.${t.table.schema}.${t.table.name}`,
  );

  const text = subgraphToDbml(catalog, {
    scope,
    resolveConnectionName: resolve,
    subgraphTableKeys: subgraph.subgraphTableKeys,
    otherTableNames,
  });

  if (text.length > budget) return null;

  const coveredTables = collectTableKeys(
    subgraph.subgraphTables.map((t) => ({
      connectionName: t.conn.connectionName,
      schema: t.table.schema,
      name: t.table.name,
    })),
  );

  return { text, detail: "dbml", truncated: false, coveredTables };
}

function collectScopeTables(catalog: Catalog, scope?: string[]) {
  const tables: { connectionName: string; schema: string; name: string }[] = [];
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const schema of conn.schemas) {
      for (const table of schema.tables) {
        tables.push({ connectionName: conn.connectionName, schema: schema.name, name: table.name });
      }
    }
  }
  return tables;
}

function buildTieredSkeleton(catalog: Catalog, scope: string[] | undefined, budget: number, resolve: NameResolver): Skeleton {
  for (const detail of TIERS) {
    const text = render(catalog, detail, scope, budget, resolve);
    if (text === null) continue;

    if (detail !== "dbml") {
      return { text, detail, truncated: false };
    }

    const coveredTables = collectTableKeys(collectScopeTables(catalog, scope));
    return { text, detail: "dbml", truncated: false, coveredTables };
  }

  const text = render(catalog, "tables", scope, budget, resolve, true) as string;
  return { text, detail: "tables", truncated: true };
}

function render(
  catalog: Catalog,
  detail: SkeletonDetail,
  scope: string[] | undefined,
  budget: number,
  resolve: NameResolver,
  truncate = false,
): string | null {
  if (detail === "dbml") return renderDbml(catalog, scope, budget, resolve);
  const parts: string[] = [];
  let size = 0;
  for (const line of skeletonLines(catalog, detail, scope, resolve)) {
    size += line.length + 1;
    if (size > budget) {
      if (!truncate) return null;
      parts.push(TRUNCATION_MARKER);
      return parts.join("\n");
    }
    parts.push(line);
  }
  return parts.join("\n");
}

function renderDbml(catalog: Catalog, scope: string[] | undefined, budget: number, resolve: NameResolver): string | null {
  let estimate = 0;
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const schema of conn.schemas) {
      estimate += estimateDbmlChars(schema.tables);
      if (estimate > budget) return null;
    }
  }
  const text = catalogToDbml(catalog, { scope, resolveConnectionName: resolve });
  return text.length > budget ? null : text;
}

function* skeletonLines(
  catalog: Catalog,
  detail: SkeletonDetail,
  scope: string[] | undefined,
  resolveConnectionName: NameResolver,
): Generator<string> {
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    const extras = [conn.description || null, conn.tags?.length ? `tags: ${conn.tags.join(", ")}` : null].filter(Boolean);
    yield `connection ${conn.connectionName} (${conn.engine} database "${conn.database}")${extras.length ? ` — ${extras.join("; ")}` : ""}`;
    for (const schema of conn.schemas) {
      for (const t of schema.tables) {
        const header = `  ${tableHeader(t)}`;
        if (detail === "tables" || t.columns.length === 0) {
          yield header;
          continue;
        }

        const cols = detail === "columns" ? t.columns.map((c) => formatColumn(c, t)).join(", ") : t.columns.map((c) => c.name).join(", ");
        yield `${header}\n    ${cols}`;
      }
    }
  }

  for (const v of catalog.virtualFks) {
    const from = resolveConnectionName(v.fromConnection);
    const to = resolveConnectionName(v.toConnection);
    if (!inScope(from, scope) || !inScope(to, scope)) continue;
    yield `VIRTUAL FK: ${from}.${v.fromSchema}.${v.fromTable} → ${vfkSummary(v, resolveConnectionName)}`;
  }
}
