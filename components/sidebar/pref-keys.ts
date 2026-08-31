// Shared between the sidebar (reads it via usePref) and the authenticated
// layout (seeds it server-side, app/(app)/layout.tsx) — same reason
// app/(app)/ai/ai-pref-keys.ts exists: the key can't live only inside the
// client hook that reads it, or the two spellings could drift silently.
export const SIDEBAR_CONNECTION_PREF_KEY = "sidebar.connection";

export const SIDEBAR_OPEN_PREF_KEY = "sidebar.open";
