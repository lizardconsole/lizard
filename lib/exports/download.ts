"use client";

// Fetches a finished export job's file as a blob and triggers a save via a
// synthetic anchor click, rather than a plain `<a href download>` — a real
// navigation-style anchor click on an attachment response gets picked up by
// nextjs-toploader as an in-app navigation that never "completes" from its
// point of view, leaving the top loading bar spinning indefinitely.
export async function downloadExportedFile(jobId: string, filename: string): Promise<boolean> {
  const res = await fetch(`/api/exports/${jobId}/download`);
  if (!res.ok) return false;
  const blob = await res.blob();
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
  return true;
}
