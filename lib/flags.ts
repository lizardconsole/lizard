import { llmSettings } from "@/config/ai";
import { FEATURES } from "@/config/features";
import { isStorageConfigured } from "@/lib/storage/config";

export interface FeatureFlags {
  ai: boolean;
  export: boolean;
  import: boolean;
  backup: boolean;
  storage: boolean;
}

export function readFeatureFlags(): FeatureFlags {
  return {
    ai: llmSettings !== null,
    export: FEATURES.has("export"),
    import: FEATURES.has("import"),
    backup: FEATURES.has("backup"),
    storage: isStorageConfigured(),
  };
}
