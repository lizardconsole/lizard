"use client";

import type { FeatureFlags } from "@/lib/flags";

// Plain module state rather than context or a query: every flag is env-derived,
// so it is identical for every user and cannot change without a restart. That
// is also why module state is safe here despite being shared across concurrent
// SSR requests — nothing in it is user-specific. Do not put a per-user value
// behind this.
//
// Every flag defaults off, so an entry point never flashes in before the
// server's value arrives. Adding a field to FeatureFlags will fail to compile
// here until it gets a default, which is the point.
let flags: FeatureFlags = { ai: false, export: false, import: false };

// A wrapper, not a sibling, so the values are set before any consumer renders.
export function FeatureFlagsProvider({ value, children }: { value: FeatureFlags; children: React.ReactNode }) {
  flags = value;
  return children;
}

// Not "useFlag": there's no hook state involved (no useState/useContext) —
// it's a synchronous read of module state, safe to call anywhere, not just
// component bodies. A "use" prefix would misleadingly imply React hook
// semantics (rules-of-hooks, reactivity) that don't apply here.
export function feature<K extends keyof FeatureFlags>(flag: K): FeatureFlags[K] {
  return flags[flag];
}
