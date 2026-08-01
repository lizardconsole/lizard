// Throws on failure so the async Button (components/button) can toast it.
export async function saveOverride(body: Record<string, unknown>): Promise<void> {
  const res = await fetch("/api/overrides", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    // The API answers failures as `{ error: "..." }` (lib/api.ts fail()).
    const detail = await res
      .json()
      .then((body: { error?: string }) => body?.error)
      .catch(() => undefined);
    throw new Error(detail || `Could not save (${res.status})`);
  }
}
