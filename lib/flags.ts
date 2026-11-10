import { llmSettings } from "@/lib/ai/config";
import { isStorageConfigured } from "@/lib/storage/config";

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
  ai: boolean;
  export: boolean;
  import: boolean;
  backup: boolean;
  storage: boolean;
}

export function readFeatureFlags(): FeatureFlags {
  const features = enabledFeatures();
  return {
    ai: llmSettings !== null,
    export: features.has("export"),
    import: features.has("import"),
    backup: features.has("backup"),
    storage: isStorageConfigured(),
  };
}
