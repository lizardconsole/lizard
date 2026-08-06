// The schema description embedded in the planning agent's system prompt.
//
// The original design was strictly "ls -R": table names only, with the model
// spending a tool call per table to get columns. That keeps the prompt small,
// but every tool call is a *sequential* LLM round-trip, and round-trips are
// the dominant cost of a planning run — a question needing two tables
// typically cost three round-trips (explore, describe, submit) where the
// model had enough information to answer in one.
//
// So the skeleton is now as detailed as the scope's size allows. Three tiers,
// richest-first, picked by whether the rendered text fits
// AI_SKELETON_CHAR_BUDGET:
//
//   columns  full column lists with types/pk/fk/enum — the model has
//            everything describe_table would have told it, so it can call the
//            terminal tool on turn 1
//   names    bare column names — enough to pick the right tables and columns,
//            with describe_table left for types and enum values
//   tables   table names only — the original behaviour, for fleets too large
//            to describe any other way
//
// The prompt tells the model which tier it got (see ./prompts/system.ts), so
// "call the terminal tool immediately" is only claimed when it's actually true.
//
// The whole thing sits behind an Anthropic cache breakpoint, so the larger
// prompt is processed at full price once and read back cheaply for every
// later question against the same scope.
import type { Catalog } from "@/lib/types";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import { AI_SKELETON_CHAR_BUDGET } from "@/config";
import { connectionNameResolver, formatColumn, inScope, tableHeader } from "./catalog-text";

export type SkeletonDetail = "columns" | "names" | "tables";

export interface Skeleton {
  text: string;
  detail: SkeletonDetail;
  /**
   * The listing was cut off at the budget — the model has NOT seen every
   * table, and must be told so (see ./prompts/system.ts). Silently truncating
   * is the dangerous case: the model would write confident SQL against
   * whatever prefix it happened to get and treat anything missing as
   * nonexistent.
   */
  truncated: boolean;
}

const TIERS: SkeletonDetail[] = ["columns", "names", "tables"];
const TRUNCATION_MARKER = "… (listing truncated — more tables exist than are shown)";

/**
 * Renders the richest tier that fits `budget`.
 *
 * Each attempt aborts the moment it exceeds the budget rather than rendering
 * everything and measuring afterwards — on a fleet with tens of thousands of
 * tables, building the full "columns" text only to throw it away would cost
 * more than the round-trips this is trying to save. So the work stays bounded
 * by the budget rather than by the size of the catalog.
 *
 * "tables" is the floor, and it truncates rather than falling through: past a
 * certain fleet size no tier fits, and a listing of every table in a thousand
 * microservice databases would exceed the model's context window outright.
 * Truncating and saying so beats both shipping an oversized prompt the
 * provider rejects and pretending the listing is complete.
 */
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

function* skeletonLines(catalog: Catalog, detail: SkeletonDetail, scope: string[] | undefined): Generator<string> {
  for (const conn of catalog.connections) {
    if (!inScope(conn.connectionName, scope) || conn.error) continue;
    yield `connection ${conn.connectionName} (${conn.engine} database "${conn.database}")`;
    for (const schema of conn.schemas) {
      for (const t of schema.tables) {
        const header = `  ${tableHeader(t)}`;
        if (detail === "tables" || t.columns.length === 0) {
          yield header;
          continue;
        }
        // Widget overrides are deliberately omitted here even though
        // describe_table reports them: they steer how a value is *rendered*
        // in the browse UI, which has no bearing on writing SQL, and at
        // skeleton scale they'd cost budget on every table.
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
