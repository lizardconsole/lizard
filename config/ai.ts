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
export const AI_DASHBOARD_MAX_EXPLORATION_STEPS = 8;

// The generate-dashboard page lets someone raise this for a genuinely wide
// prompt — this is the hard ceiling that request-level override can't cross.
export const AI_DASHBOARD_MAX_EXPLORATION_STEPS_CEILING = 40;

// Per-panel fix loop (app/api/ai/fix-panel.ts) — separate, small budget.
export const AI_PANEL_FIX_MAX_STEPS = 4;

// Most connections a single question may span.
//
// A federated query ATTACHes every connection it touches, and the planner has
// to hold all of their schemas in one prompt — so "all of them" is not a
// meaningful scope at a database per microservice. The cap is deliberately
// generous: it exists to stop a runaway scope (a UI bug, a pasted list, a
// "select all"), not to second-guess someone who genuinely joins across
// dozens of services. Past it, the answer is to pick the connections that
// matter individually rather than to widen the net.
export const AI_MAX_SCOPE_CONNECTIONS = 50;

// How much of the system prompt the schema skeleton may occupy, in
// characters (~4 chars/token, so ~15k tokens at the default).
//
// This is a latency dial, not just a cost one. Every exploration step is a
// sequential LLM round-trip, and the round-trips exist only because the
// model has to ask for structure it wasn't given. Spending a bigger budget
// up front — full column lists instead of table names — lets it call the
// terminal tool on turn 1, trading one larger (and prompt-cached, so cheap
// after the first question) prompt for two or three fewer round-trips.
// See app/api/ai/skeleton.ts for the tiers this budget picks between.
export const AI_SKELETON_CHAR_BUDGET = 60_000;

// Anthropic prompt-cache lifetime for the system prompt and the tool-loop's
// message prefix. "1h" costs more to write than the default "5m" but the
// skeleton is identical for every question against the same scope, so an
// hour of interactive use reads it back at ~10% of input price — and, more
// to the point here, skips reprocessing it. Ignored by other providers.
export const AI_PROMPT_CACHE_TTL = "1h" as const;

// The maximum number of times the agent should try to fix and rerun a failed query.
export const AI_MAX_QUERY_RETRIES = 3;

export const AI_DASHBOARD_FIX_MAX_RETRIES = 2;
