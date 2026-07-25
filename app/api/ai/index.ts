// AI text-to-SQL / text-to-chart planning. The model only ever produces a
// structured plan (validated with zod); execution always goes through the SQL
// Guard + read-only roles. The guard, not the prompt, is the security boundary.
//
// Schema exploration is on-demand rather than a full catalog dump — see
// ./agent.ts for the tool-calling loop and ./catalog-tools.ts for the
// catalog slicing it calls into.
import { z } from "zod";
import type { AiAgentEvent, AiQueryPlan, ChartSpec } from "@/lib/types";
import { runPlanningAgent, drainPlan } from "./agent";

// ---------- plans & validation ----------

const planSchema = z.object({
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  explanation: z.string(),
});

const chartSpecSchema = z.object({
  title: z.string(),
  chartType: z.enum(["line", "bar", "pie", "stat", "table", "area"]),
  target: z.enum(["single", "federated"]),
  connections: z.array(z.string()).min(1),
  sql: z.string().min(1),
  dialect: z.enum(["postgres", "mysql", "duckdb"]),
  xField: z.string().nullable(),
  yFields: z.array(z.string()),
  seriesField: z.string().nullable(),
});

const SQL_RULES = `- Decide the target:
  - If every table you need lives in ONE connection:
    - target: "single"
    - dialect: the connection's database engine ("postgres" or "mysql")
    - connections: [that connection]
    - Table references:
      - For postgres: qualify as "schema.table" (e.g. "public.users").
      - For mysql: qualify as "table" (e.g. "users") (do NOT prefix with schema or database name, quote using backticks if necessary).
  - If tables span MULTIPLE connections:
    - target: "federated"
    - dialect: "duckdb"
    - connections: all involved connections
    - Table references: EVERY table reference MUST be fully qualified as connection_name.schema.table (e.g. "users_service.public.users" for postgres tables, and "orders_service.orders_service.orders" for mysql tables since mysql maps database to a synthetic schema name equal to the database).
- DuckDB dialect is Postgres-like: date_trunc, intervals, joins, CTEs all work. Prefer ANSI SQL that works in both.
- Never join two tables unless a real foreign key or a declared VIRTUAL FK actually connects them — check describe_table's fk→ annotations and call get_relations before joining, don't join tables just because column names look related (e.g. both have a user_id or status column). If no relation exists between the tables a question seems to need, don't invent a join condition — answer from a single table instead, or say in the explanation that the tables aren't related.
- Cross-connection joins have no real foreign keys — use the declared VIRTUAL FK hints (and the get_relations tool) to find the join columns.
- Use enum values exactly as listed. Quote nothing that doesn't need quoting.
- Prefer an explicit LIMIT for top-N questions; keep result sets small and aggregate where sensible.
- Money columns named *_cents are integer cents: divide by 100.0 for currency amounts.
- explanation: one or two plain-language sentences of what the query does and which services it touches.`;

const CHART_RULES = `- The SQL's output columns feed the chart: xField and every yFields entry MUST be output column names of your SQL.
- chartType: "line"/"area" for time series (x temporal), "bar" for categorical comparisons, "pie" only for ≤8 categories share-of-whole, "stat" for a single number, "table" otherwise.
- seriesField: optional categorical output column that splits into multiple series.
- Aggregate to a sensible grain (e.g. per month) and ORDER BY the x column.`;

// An async generator: yields progress (AiAgentEvent) as the model explores
// the catalog, then returns the finished plan once it calls submit_plan.
// `for await`/`yield*` (see /api/ai/query's route) gets both live.
export async function* planQuery(
  question: string,
  scope?: string[],
  signal?: AbortSignal,
): AsyncGenerator<AiAgentEvent<AiQueryPlan>, AiQueryPlan> {
  return yield* runPlanningAgent({
    question,
    scope,
    extraSystemRules: SQL_RULES,
    finalTool: { name: "submit_plan", description: "Submit the finished query plan.", schema: planSchema },
    signal,
  });
}

export async function planChart(prompt: string, scope?: string[]): Promise<ChartSpec> {
  const spec = await drainPlan(
    runPlanningAgent({
      question: prompt,
      scope,
      extraSystemRules: `${SQL_RULES}\n\nYou are planning a CHART. Additional rules:\n${CHART_RULES}`,
      finalTool: { name: "submit_chart_plan", description: "Submit the finished chart plan.", schema: chartSpecSchema },
    }),
  );
  // linkTo/thresholds/cacheSeconds are user-configured in SpecControls after
  // the fact, not something worth asking the model to guess at — default null.
  return { ...spec, linkTo: null, thresholds: null, cacheSeconds: null };
}
