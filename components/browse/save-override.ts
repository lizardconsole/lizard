import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";

export interface ValidateComputedColumnParams {
  connection: string;
  table: string;
  schema: string | undefined;
  expression: string;
}

export async function validateComputedColumn(
  params: ValidateComputedColumnParams,
): Promise<{ ok: true } | { ok: false; error: string }> {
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

export interface DeleteColumnOverrideParams {
  ids: string[];
}

export async function deleteColumnOverride(params: DeleteColumnOverrideParams): Promise<void> {
  await request.del("/api/overrides", undefined, { params: { ids: params.ids } });
}
