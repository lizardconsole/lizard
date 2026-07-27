// AI planning-agent limits: how far the on-demand schema-exploration tool
// loop (lib/ai/agent.ts) can go. The matching request timeout lives in the
// routes themselves as `maxDuration` — Next reads segment config statically,
// so it can't be imported from here.

// Bounds the exploration loop so a confused model can't run away — if it's
// not settled on a plan by then, that's a signal the question needs to be
// more specific, not that it should keep guessing.
export const AI_MAX_EXPLORATION_STEPS = 8;
