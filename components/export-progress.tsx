"use client";

// No UI of its own — mounted once in AppShell so a queued export job's
// progress survives its originating ExportDialog closing, or the user
// navigating away entirely. ExportDialog only registers the job (see
// lib/exports/active-jobs' localStorage list) and closes; this is what
// actually polls it to completion, surfaced via sonner's persistent
// (duration: Infinity) loading toast — the app's existing "background task
// with a cancel button" pattern (components/ui/sonner.tsx, already mounted
// in app/layout.tsx) rather than a bespoke card.
import { toast } from "sonner";
import { useTick } from "@/hooks/use-tick";
import { getActiveExportJobs, removeActiveExportJob } from "@/lib/exports/active-jobs";
import { downloadExportedFile } from "@/lib/exports/download";

const POLL_MS = 2000;

function cancel(jobId: string) {
  fetch(`/api/exports/${jobId}/cancel`, { method: "POST" }).catch(() => {});
  removeActiveExportJob(jobId);
  toast.dismiss(jobId);
}

export function ExportProgress() {
  useTick(() => {
    getActiveExportJobs().forEach(async (j) => {
      try {
        const res = await fetch(`/api/exports/${j.jobId}/status`);
        if (!res.ok) throw new Error();
        const body = await res.json();
        if (body.status === "queued" || body.status === "running") {
          toast.loading(`${j.label} — ${body.status === "queued" ? "queued…" : "exporting…"}`, {
            id: j.jobId,
            duration: Infinity,
            cancel: { label: "Cancel", onClick: () => cancel(j.jobId) },
          });
        } else if (body.status === "done") {
          // Downloading here automatically (rather than offering an action)
          // would race the Settings > Exports tab's own manual Download
          // button for the same job — the server deletes the file the
          // moment either side fetches it, so whichever fires first leaves
          // the other with a silent "Export not ready". One explicit click
          // is the only trigger, same as the settings tab.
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
      } catch {
        // transient (offline, blip) — retried on the next tick
      }
    });
  }, POLL_MS);

  return null;
}
