import { env } from "./env";

const OPTIONAL_FEATURES = ["import", "export", "backup"];

const listed = env.str
  .lower("LIZARD_FEATURES", "import,export")
  .split(",")
  .map((f) => f.trim())
  .filter((f) => f && f !== "none");

const unknown = listed.find((f) => !OPTIONAL_FEATURES.includes(f));
if (unknown) throw new Error(`LIZARD_FEATURES has unknown feature "${unknown}" — use ${OPTIONAL_FEATURES.join(", ")} or none`);

export const FEATURES: ReadonlySet<string> = new Set(listed);
