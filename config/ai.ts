// AI planning-agent limits: how far the on-demand schema-exploration tool
// loop (lib/ai/agent.ts) can go. The matching request timeout lives in the
// routes themselves as `maxDuration` — Next reads segment config statically,
// so it can't be imported from here.

// Bounds the exploration loop so a confused model can't run away — if it's
// not settled on a plan by then, that's a signal the question needs to be
// more specific, not that it should keep guessing.
export const AI_MAX_EXPLORATION_STEPS = 8;

// A whole-dashboard plan does proportionally more exploration than one
// query, so it gets its own, larger ceiling.
export const AI_DASHBOARD_MAX_EXPLORATION_STEPS = 16;

// The generate-dashboard page lets someone raise this for a genuinely wide
// prompt — this is the hard ceiling that request-level override can't cross.
export const AI_DASHBOARD_MAX_EXPLORATION_STEPS_CEILING = 40;

// Per-panel fix loop (app/api/ai/fix-panel.ts) — separate, small budget.
export const AI_PANEL_FIX_MAX_STEPS = 4;

export const AI_DASHBOARD_VALIDATION_CONCURRENCY = 6;

export const AI_MAX_SCOPE_CONNECTIONS = 50;
export const AI_SKELETON_CHAR_BUDGET = 60_000;

export const AI_PROMPT_CACHE_TTL = "1h" as const;

// The maximum number of times the agent should try to fix and rerun a failed query.
export const AI_MAX_QUERY_RETRIES = 3;

export const AI_DASHBOARD_FIX_MAX_RETRIES = 2;
