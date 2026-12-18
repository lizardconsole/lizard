import type { ConnectionConfig } from "@/lib/types";
import { supportsSchemas } from "@/lib/connection-files";
import { listTableNames } from "@/lib/introspect/table-names";
import { listTableOverridesForConnection } from "@/lib/metadata/store";
import { resolveTableOverride } from "@/lib/introspect/overrides";
import { humanize } from "@/lib/introspect/heuristics";
import { signature } from "@/lib/utils";

export interface TableSearchHit {
  connection: string;
  connectionId: string;
  schema: string | undefined;
  table: string;
  label: string;
  isView: boolean;
  view?: string | undefined;
}

export interface TableSearchResult {
  hits: TableSearchHit[];
  scannedConnections: number;
}

interface Params {
  q: string;
  schema: string | undefined;
  limit?: number;
  views?: ReadonlyMap<string, string>;
}

export function tableViewKey(connectionId: string, schema: string, table: string): string {
  return signature(connectionId, schema, table);
}

const DEFAULT_LIMIT = 50;

interface ScoredHit {
  hit: TableSearchHit;
  score: number;
}

function matchScore(q: string, name: string, label: string): number {
  if (!q) return 0;
  const inName = name.includes(q);
  const inLabel = label.includes(q);
  if (!inName && !inLabel) return -1;
  if (name.startsWith(q) || label.startsWith(q)) return 2;
  return 1;
}

export async function runTableSearch(connections: ConnectionConfig[], params: Params): Promise<TableSearchResult> {
  const q = params.q.trim().toLowerCase();
  const schemaFilter = params.schema?.trim().toLowerCase();
  const limit = params.limit ?? DEFAULT_LIMIT;

  const scored: ScoredHit[] = [];

  await Promise.all(
    connections.map(async (conn) => {
      const entries = await listTableNames(conn);
      if (entries.length === 0) return;
      const overrides = await listTableOverridesForConnection(conn.id);
      const hasSchema = supportsSchemas(conn);
      for (const e of entries) {
        if (schemaFilter && !e.schema.toLowerCase().startsWith(schemaFilter)) continue;
        const o = resolveTableOverride(overrides, conn.id, e.schema, e.name);
        if (o?.hidden) continue;
        const label = o?.label || humanize(e.name);
        const score = matchScore(q, e.name.toLowerCase(), label.toLowerCase());
        if (score < 0) continue;
        scored.push({
          score,
          hit: {
            connection: conn.name,
            connectionId: conn.id,
            schema: hasSchema ? e.schema : undefined,
            table: e.name,
            label,
            isView: e.kind === "view",
            view: params.views?.get(tableViewKey(conn.id, e.schema, e.name)),
          },
        });
      }
    }),
  );

  scored.sort((a, b) => b.score - a.score || a.hit.label.localeCompare(b.hit.label));
  return {
    hits: scored.slice(0, limit).map((s) => s.hit),
    scannedConnections: connections.length,
  };
}
