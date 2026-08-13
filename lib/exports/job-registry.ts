// In-memory registry of in-flight export jobs' AbortControllers — this is a
// single long-lived Node process (confirmed self-hosted, not serverless), so
// a plain module-scope Map *is* the queue's cancellation index. Nothing here
// needs to survive a restart: a job orphaned by one is caught instead by
// pruneExportJobs' stale-running sweep in lib/metadata/store.ts.
const controllers = new Map<string, AbortController>();

export function registerExportJob(jobId: string, controller: AbortController): void {
  controllers.set(jobId, controller);
}

export function unregisterExportJob(jobId: string): void {
  controllers.delete(jobId);
}

// True if a running job was found and told to stop; false if it had already
// finished (or this process never held it — e.g. a stale row from before a
// restart), in which case there's nothing left to abort.
export function cancelExportJob(jobId: string): boolean {
  const controller = controllers.get(jobId);
  if (!controller) return false;
  controller.abort();
  return true;
}
