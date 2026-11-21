import type { BlockSpec } from "@/lib/types";
import { getUserById } from "@/lib/auth/store";
import { filterReadablePanels } from "@/lib/auth/session";
import { listDashboards } from "@/lib/metadata/store";
import { listExploreViews } from "@/lib/metadata/explore-views";
import { lines } from "@/lib/str";

const MAX_EXAMPLES = 3;
const MAX_DASHBOARDS = 50;
const MIN_WORD_LENGTH = 3;

interface ScoredSpec {
  spec: BlockSpec;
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

function exampleBlock({ title, query }: BlockSpec): string {
  const fence = query.dialect === "mongo" ? "js" : "sql";
  return `\`\`\`${fence}\n// ${title || "untitled"} — connections: ${query.connections.join(", ")}\n${query.sql.trim()}\n\`\`\``;
}

export async function savedQueryExamples(actorId: string | undefined, scope: string[], question: string): Promise<string> {
  if (!actorId) return "";
  const user = await getUserById(actorId);
  if (!user) return "";

  const [views, dashboards] = await Promise.all([
    listExploreViews(user.id),
    listDashboards({ userId: user.id, isAdmin: user.isAdmin, limit: MAX_DASHBOARDS }),
  ]);
  const readable = await Promise.all(dashboards.rows.map((d) => filterReadablePanels(user, d)));
  const specs = [...views.map((v) => v.spec), ...readable.flatMap((d) => d.panels.map((p) => p.spec))];

  const inScope = new Set(scope);
  const asked = words(question);
  const seen = new Set<string>();
  const scored: ScoredSpec[] = [];
  for (const spec of specs) {
    const sql = spec.query.sql.trim();
    if (!sql || seen.has(sql) || spec.query.connections.length === 0) continue;
    if (!spec.query.connections.every((c) => inScope.has(c))) continue;
    seen.add(sql);
    const score = [...words(`${spec.title} ${sql}`)].filter((w) => asked.has(w)).length;
    if (score > 0) scored.push({ spec, score });
  }

  const picked = scored.sort((a, b) => b.score - a.score).slice(0, MAX_EXAMPLES);
  if (picked.length === 0) return "";
  return lines.dual(
    "Saved queries that already run on these connections, for reference:",
    picked.map(({ spec }) => exampleBlock(spec)),
  );
}
