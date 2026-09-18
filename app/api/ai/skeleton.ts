import type { Catalog } from "@/lib/types";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import { catalogToDbml, estimateDbmlChars } from "@/lib/introspect/dbml";
import { AI_SKELETON_CHAR_BUDGET } from "@/config";
import { connectionNameResolver, findTable, formatColumn, inScope, tableHeader } from "./catalog-text";
import type { OverviewCovers } from "./tools/describe-table";

export type SkeletonDetail = "dbml" | "columns" | "names" | "tables";

export interface Skeleton {
  text: string;
  detail: SkeletonDetail;
  truncated: boolean;
}

const TIERS: SkeletonDetail[] = ["dbml", "columns", "names", "tables"];
const TRUNCATION_MARKER = "… (listing truncated — more tables exist than are shown)";

export function skeletonCovers(skeleton: Skeleton, catalog: Catalog): OverviewCovers | undefined {
  if (skeleton.detail !== "dbml" || skeleton.truncated) return undefined;
  return (ref) => !!findTable(catalog, ref.connection, ref.schema, ref.table);
}

export function buildSkeleton(catalog: Catalog, scope?: string[], budget = AI_SKELETON_CHAR_BUDGET): Skeleton {
  for (const detail of TIERS) {
    const text = render(catalog, detail, scope, budget);
    if (text !== null) return { text, detail, truncated: false };
  }
  const text = render(catalog, "tables", scope, budget, true) as string;
  return { text, detail: "tables", truncated: true };
}

function render(
  catalog: Catalog,
  detail: SkeletonDetail,
  scope: string[] | undefined,
  budget: number,
  truncate = false,
): string | null {
  if (detail === "dbml") return renderDbml(catalog, scope, budget);
  const parts: string[] = [];
  let size = 0;
  for (const line of skeletonLines(catalog, detail, scope)) {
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

function renderDbml(catalog: Catalog, scope: string[] | undefined, budget: number): string | null {
  let estimate = 0;
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    for (const schema of conn.schemas) {
      estimate += estimateDbmlChars(schema.tables);
      if (estimate > budget) return null;
    }
  }
  const text = catalogToDbml(catalog, { scope, resolveConnectionName: connectionNameResolver(catalog) });
  return text.length > budget ? null : text;
}

function* skeletonLines(catalog: Catalog, detail: SkeletonDetail, scope: string[] | undefined): Generator<string> {
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    const extras = [conn.description || null, conn.tags?.length ? `tags: ${conn.tags.join(", ")}` : null].filter(
      Boolean,
    );
    yield `connection ${conn.connectionName} (${conn.engine} database "${conn.database}")${extras.length ? ` — ${extras.join("; ")}` : ""}`;
    for (const schema of conn.schemas) {
      for (const t of schema.tables) {
        const header = `  ${tableHeader(t)}`;
        if (detail === "tables" || t.columns.length === 0) {
          yield header;
          continue;
        }

        const cols =
          detail === "columns"
            ? t.columns.map((c) => formatColumn(c, t)).join(", ")
            : t.columns.map((c) => c.name).join(", ");
        yield `${header}\n    ${cols}`;
      }
    }
  }

  const resolveConnectionName = connectionNameResolver(catalog);
  for (const v of catalog.virtualFks) {
    const from = resolveConnectionName(v.fromConnection);
    const to = resolveConnectionName(v.toConnection);
    if (!inScope(from, scope) || !inScope(to, scope)) continue;
    yield `VIRTUAL FK: ${from}.${v.fromSchema}.${v.fromTable} → ${vfkSummary(v, resolveConnectionName)}`;
  }
}
