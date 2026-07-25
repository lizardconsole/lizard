import type { QueryResult, QueryTarget, SqlDialect } from "./query";

export interface AiQueryPlan {
  target: QueryTarget;
  connections: string[];
  sql: string;
  dialect: SqlDialect;
  explanation: string;
}

// Progress events emitted by the on-demand planning agent (lib/ai/agent.ts)
// while it explores the catalog and settles on a plan of type TPlan. Shared
// verbatim between server (lib/ai/agent.ts, the /api/ai/query route) and
// client (app/explore/ai/ai-tab.tsx) so the wire format only has one
// definition.
export type AiAgentEvent<TPlan> =
  | { type: "phase"; phase: "exploring" | "planning" }
  | { type: "tool_call"; id: string; name: string; label: string }
  | { type: "tool_result"; id: string; name: string; summary: string }
  | { type: "plan"; plan: TPlan }
  | { type: "error"; message: string };

// The full event stream /api/ai/query sends: the agent's own events plus the
// route's post-plan execution events (also SSE, also consumed by AiTab).
export type AiQueryEvent =
  | AiAgentEvent<AiQueryPlan>
  | { type: "phase"; phase: "executing" }
  | { type: "result"; result: QueryResult }
  | { type: "done" };
