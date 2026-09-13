"use client";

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
