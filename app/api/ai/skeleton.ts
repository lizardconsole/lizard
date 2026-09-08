import type { Catalog } from "@/lib/types";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import { catalogToDbml, estimateDbmlChars } from "@/lib/introspect/dbml";
import { AI_SKELETON_CHAR_BUDGET } from "@/config";
import { connectionNameResolver, formatColumn, inScope, tableHeader } from "./catalog-text";

export type SkeletonDetail = "dbml" | "columns" | "names" | "tables";

export interface Skeleton {
  text: string;
  detail: SkeletonDetail;
  truncated: boolean;
}

const TIERS: SkeletonDetail[] = ["dbml", "columns", "names", "tables"];
const TRUNCATION_MARKER = "… (listing truncated — more tables exist than are shown)";

export function buildSkeleton(catalog: Catalog, scope?: string[], budget = AI_SKELETON_CHAR_BUDGET): Skeleton {
  for (const detail of TIERS) {
    const text = render(catalog, detail, scope, budget);
    if (text !== null) return { text, detail, truncated: false };
  }
  const text = render(catalog, "tables", scope, budget, true) as string;
  return { text, detail: "tables", truncated: true };
}

/**
 * The rendered skeleton, or null if it went over `budget` partway through.
 *
 * With `truncate`, it never returns null: it stops at the budget, appends a
 * marker, and returns what fit.
 */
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
  // The generator is lazy, so a tier that blows its budget in the first
  // hundred lines never formats the hundred-thousandth table.
  for (const line of skeletonLines(catalog, detail, scope)) {
    size += line.length + 1; // +1 for the newline join() will add
    if (size > budget) {
      if (!truncate) return null;
      parts.push(TRUNCATION_MARKER);
      return parts.join("\n");
    }
    parts.push(line);
  }
  return parts.join("\n");
}

// Generated whole-document rather than line by line, so an oversized scope is
// rejected on a cheap arithmetic estimate before @dbml/core is ever handed
// 20,000 tables to format.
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

  // Virtual FKs are the only way a cross-connection join is knowable, and
  // there are rarely many, so they're listed in full at every tier.
  const resolveConnectionName = connectionNameResolver(catalog);
  for (const v of catalog.virtualFks) {
    const from = resolveConnectionName(v.fromConnection);
    const to = resolveConnectionName(v.toConnection);
    if (!inScope(from, scope) || !inScope(to, scope)) continue;
    yield `VIRTUAL FK: ${from}.${v.fromSchema}.${v.fromTable} → ${vfkSummary(v, resolveConnectionName)}`;
  }
}
