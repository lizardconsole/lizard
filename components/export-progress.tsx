"use client";

import { toast } from "sonner";
import { request } from "@/lib/request";
import { useTick } from "@/hooks/use-tick";
import { getActiveExportJobs, removeActiveExportJob } from "@/lib/exports/active-jobs";
import { downloadExportedFile } from "@/lib/exports/download";

const POLL_MS = 2000;

function cancel(jobId: string) {
  request.post(`/api/exports/${jobId}/cancel`).catch(() => {});
  removeActiveExportJob(jobId);
  toast.dismiss(jobId);
}

export function ExportProgress() {
  useTick(() => {
    getActiveExportJobs().forEach(async (j) => {
      try {
        const body = await request<{ status: string; error?: string | null }>(`/api/exports/${j.jobId}/status`);
        if (body.status === "queued" || body.status === "running") {
          toast.loading(`${j.label} — ${body.status === "queued" ? "queued…" : "exporting…"}`, {
            id: j.jobId,
            duration: Infinity,
            cancel: { label: "Cancel", onClick: () => cancel(j.jobId) },
          });
        } else if (body.status === "done") {
          removeActiveExportJob(j.jobId);
          toast.success(`${j.label} is ready`, {
            id: j.jobId,
            action: {
              label: "Download",
              onClick: async () => {
                const ok = await downloadExportedFile(j.jobId, j.label);
                if (!ok) toast.error(`${j.label}: already downloaded or expired`);
              },
            },
          });
        } else if (body.status === "error") {
          removeActiveExportJob(j.jobId);
          toast.error(body.error ?? `${j.label} failed`, { id: j.jobId });
        } else if (body.status === "cancelled") {
          removeActiveExportJob(j.jobId);
          toast.dismiss(j.jobId);
        }
      } catch {}
    });
  }, POLL_MS);

  return null;
}
