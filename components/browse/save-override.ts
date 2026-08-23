import { dataApiUrl } from "./data-api";

// Test-runs a candidate SQL virtual-column expression against the real
// table (see app/api/data/[connection]/[table]/validate-computed-column).
// Only a genuine request failure throws — a rejected expression comes back
// as `{ ok: false, error }`, an expected outcome the editor shows inline.
export async function validateComputedColumn(params: {
  connection: string;
  table: string;
  schema?: string;
  expression: string;
}): Promise<{ ok: true } | { ok: false; error: string }> {
  const res = await fetch(
    dataApiUrl({
      connection: params.connection,
      table: params.table,
      schema: params.schema,
      path: "validate-computed-column",
    }),
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ expression: params.expression }),
    },
  );
  const body = await res.json();
  if (!res.ok) throw new Error(body?.error || `Could not validate (${res.status})`);
  return body;
}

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

// Un-promotes a virtual/nested column (column-overrides-editor.tsx's "Add
// column") by deleting its override row outright — see deleteColumnOverride's
// doc comment for why that's different from resetting an ordinary column's
// fields to default via saveOverride.
export async function deleteColumnOverride(params: {
  connectionId: string;
  schema: string;
  table: string;
  column: string;
}): Promise<void> {
  const res = await fetch(`/api/overrides?${new URLSearchParams(params)}`, { method: "DELETE" });
  if (!res.ok) {
    const detail = await res
      .json()
      .then((body: { error?: string }) => body?.error)
      .catch(() => undefined);
    throw new Error(detail || `Could not delete (${res.status})`);
  }
}
