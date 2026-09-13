import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";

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

export async function saveOverride(body: Record<string, unknown>): Promise<void> {
  await request.post("/api/overrides", body);
}

export async function deleteColumnOverride(params: {
  connectionId: string;
  schema: string;
  table: string;
  column: string;
}): Promise<void> {
  await request.del("/api/overrides", undefined, { params });
}
