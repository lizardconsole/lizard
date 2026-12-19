import "server-only";
import { PREFS_BATCH_SIZE, PREFS_FLUSH_INTERVAL } from "@/config";
import { createGlobal } from "@/lib/global";
import { createBatchedTransaction } from "./transaction";

export const prefsWrites = createGlobal("metadata.prefs.batch", () =>
  createBatchedTransaction({ name: "metadata-prefs", intervalMs: PREFS_FLUSH_INTERVAL, maxSize: PREFS_BATCH_SIZE }),
);

export function flushPrefs(): Promise<void> {
  return prefsWrites.commit();
}
