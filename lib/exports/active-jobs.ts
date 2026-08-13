"use client";

// A single global list of in-flight export job ids, independent of any one
// ExportDialog instance — the dialog hands a queued job off here and closes;
// components/export-progress.tsx (mounted once in AppShell, always alive)
// is what actually tracks it to completion. Storing the label alongside the
// id means the progress card never has to re-derive "which table, which
// format" from anywhere else.
const STORAGE_KEY = "lizard.exports.active";

export interface ActiveExportJob {
  jobId: string;
  label: string;
}

export function getActiveExportJobs(): ActiveExportJob[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function setActiveExportJobs(jobs: ActiveExportJob[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(jobs));
  } catch {
    // private browsing / quota — the job still exists server-side and is
    // still reachable from Settings > Exports, only the bottom card loses it
  }
}

export function addActiveExportJob(job: ActiveExportJob): void {
  setActiveExportJobs([...getActiveExportJobs().filter((j) => j.jobId !== job.jobId), job]);
}

export function removeActiveExportJob(jobId: string): void {
  setActiveExportJobs(getActiveExportJobs().filter((j) => j.jobId !== jobId));
}
