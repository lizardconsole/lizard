import { request } from "@/lib/request";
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
  return request.post<{ ok: true } | { ok: false; error: string }>(
    dataApiUrl({
      connection: params.connection,
      table: params.table,
      schema: params.schema,
      path: "validate-computed-column",
    }),
    { expression: params.expression },
  );
}

// Throws on failure so the async Button (components/button) can toast it.
export async function saveOverride(body: Record<string, unknown>): Promise<void> {
  // The API answers failures as `{ error: "..." }` (lib/api.ts fail()).
  await request.post("/api/overrides", body);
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
  await request.del("/api/overrides", undefined, { params });
}
