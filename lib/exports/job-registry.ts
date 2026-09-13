const controllers = new Map<string, AbortController>();

export function registerExportJob(jobId: string, controller: AbortController): void {
  controllers.set(jobId, controller);
}

export function unregisterExportJob(jobId: string): void {
  controllers.delete(jobId);
}

export function cancelExportJob(jobId: string): boolean {
  const controller = controllers.get(jobId);
  if (!controller) return false;
  controller.abort();
  return true;
}
