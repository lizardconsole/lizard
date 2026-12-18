import { env } from "./env";

const FEATURE_OPTIONS = new Set(["import", "export", "backup", "none"] as const);

const listed = env.array.oneOf("LIZARD_FEATURES", FEATURE_OPTIONS, ["import", "export"]);

export const FEATURES: ReadonlySet<string> = new Set(listed.filter((f) => f !== "none"));
