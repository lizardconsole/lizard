"use client";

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
  } catch {}
}

export function addActiveExportJob(job: ActiveExportJob): void {
  setActiveExportJobs([...getActiveExportJobs().filter((j) => j.jobId !== job.jobId), job]);
}

export function removeActiveExportJob(jobId: string): void {
  setActiveExportJobs(getActiveExportJobs().filter((j) => j.jobId !== jobId));
}
