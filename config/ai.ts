// AI planning-agent limits: how far the on-demand schema-exploration tool
// loop (lib/ai/agent.ts) can go, and how long the whole /api/ai/* request is
// allowed to run end to end (exploration + SQL generation + execution).

// Bounds the exploration loop so a confused model can't run away — if it's
// not settled on a plan by then, that's a signal the question needs to be
// more specific, not that it should keep guessing.
export const AI_MAX_EXPLORATION_STEPS = 5;

// Next.js route segment `maxDuration` for app/api/ai/query and
// app/api/ai/chart — covers the full tool-loop (several sequential LLM
// calls) plus the guarded query execution that follows it.
export const AI_ROUTE_MAX_DURATION_S = 120;
