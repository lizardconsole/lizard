import type { Actor } from "@/lib/auth/actor";
import type { QuerySpec } from "@/lib/types";
import { getUserById } from "@/lib/auth/store";
import { filterReadablePanels } from "@/lib/auth/session";
import { connectionNamesById, listDashboards } from "@/lib/metadata/dashboard";
import { listExploreViews } from "@/lib/metadata/views";
import { lines } from "@/lib/str";
import { templateVariables } from "@/lib/template";

const MAX_EXAMPLES = 3;
const MAX_DASHBOARDS = 50;
const MIN_WORD_LENGTH = 3;

interface SavedQuery {
  title: string;
  connections: string[];
  query: QuerySpec;
}

interface ScoredQuery {
  saved: SavedQuery;
  score: number;
}

function words(text: string): Set<string> {
  return new Set(
    text
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= MIN_WORD_LENGTH),
  );
}

function exampleBlock({ title, connections, query }: SavedQuery): string {
  const fence = query.dialect === "mongo" ? "js" : "sql";
  return `${title || "untitled"} — connections: ${connections.join(", ")}\n\`\`\`${fence}\n${query.sql.trim()}\n\`\`\``;
}

export async function savedQueryExamples(actor: Actor | undefined, scope: string[], question: string): Promise<string> {
  if (!actor) return "";
  const user = await getUserById(typeof actor === "string" ? actor : actor.id);
  if (!user) return "";

  const [views, dashboards] = await Promise.all([
    listExploreViews(user.id),
    listDashboards({ userId: user.id, isAdmin: user.isAdmin, limit: MAX_DASHBOARDS }),
  ]);
  const readable = await Promise.all(dashboards.rows.map((d) => filterReadablePanels(user, d)));
  const sources = [
    ...views.map((v) => ({ title: v.name, connections: v.connections, query: v.spec.query })),
    ...readable.flatMap((d) => d.panels.map((p) => ({ title: p.title, connections: p.connections, query: p.spec.query }))),
  ];
  const nameById = await connectionNamesById(sources.flatMap((s) => s.connections));

  const inScope = new Set(scope);
  const asked = words(question);
  const seen = new Set<string>();
  const scored: ScoredQuery[] = [];
  for (const source of sources) {
    const sql = source.query.sql.trim();
    const connections = source.connections.flatMap((id) => nameById.get(id) ?? []);
    if (!sql || seen.has(sql) || connections.length === 0 || templateVariables(sql).length > 0) continue;
    if (!connections.every((c) => inScope.has(c))) continue;
    seen.add(sql);
    const score = [...words(`${source.title} ${sql}`)].filter((w) => asked.has(w)).length;
    if (score > 0) scored.push({ saved: { ...source, connections }, score });
  }

  const picked = scored.sort((a, b) => b.score - a.score).slice(0, MAX_EXAMPLES);
  if (picked.length === 0) return "";
  return lines.dual(
    "Saved queries that already run on these connections, for reference:",
    picked.map(({ saved }) => exampleBlock(saved)),
  );
}
