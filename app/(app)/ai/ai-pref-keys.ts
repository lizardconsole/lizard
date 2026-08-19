// Pref keys the Ask AI layout's server component (layout.tsx) and client
// provider (ai-conversation-provider.tsx) both need to name identically.
// Deliberately no "use client" directive and no runtime logic — a plain
// constant imported from a "use client" module doesn't reliably resolve for
// a server component (the client boundary swaps it for a stub), the same
// reasoning lib/query-keys.ts's own header comment gives for keeping shared
// keys in one directive-free file rather than inside whichever hook reads
// them.
export const SCOPE_PREF_KEY = "ai.scope";
