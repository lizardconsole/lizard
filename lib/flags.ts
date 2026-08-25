// Static feature flags, read from env once per server render.
//
// Server-only (it reads process.env). Everything here must be the same for
// every user and every request — a per-user decision is a permission, not a
// flag, and belongs with the auth checks instead.
//
// To add a flag: one field, one line in readFeatureFlags. The client picks it
// up with feature("name") and needs no other change.
import { isAiConfigured } from "@/lib/ai/config";

// Comma-separated list of feature names, e.g. LIZARD_FEATURES=import,export
// — a name's presence in the list turns it on. One env var for the whole
// family instead of one per flag, so enabling a new one later is just
// appending a name here and to the list below, no new env var to document.
function enabledFeatures(): Set<string> {
  const flags = process.env.LIZARD_FEATURES ?? "import,export";
  return new Set(
    flags
      .split(",")
      .map((f) => f.trim())
      .filter(Boolean),
  );
}

export interface FeatureFlags {
  /** Any AI provider configured — gates every AI entry point. */
  ai: boolean;
  /** LIZARD_FEATURES=export — the Export button on browse/query results. */
  export: boolean;
  /**
   * LIZARD_FEATURES=import — the Import CSV button (writes into a connected
   * database). Dashboard JSON import isn't behind this: it only touches
   * Lizard's own metadata store, not a customer database, and always shows.
   */
  import: boolean;
}

export function readFeatureFlags(): FeatureFlags {
  const features = enabledFeatures();
  return {
    ai: isAiConfigured(),
    export: features.has("export"),
    import: features.has("import"),
  };
}
