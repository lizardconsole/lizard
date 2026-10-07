import { request } from "@/lib/request";
import type { ColumnOverridePatchInput } from "@/lib/types";
import { dataApiUrl } from "./data-api";

export interface ValidateComputedColumnParams {
  connection: string;
  table: string;
  schema: string | undefined;
  expression: string;
}

interface ValidationPassed {
  ok: true;
}

interface ValidationFailed {
  ok: false;
  error: string;
}

type ComputedColumnValidation = ValidationPassed | ValidationFailed;

export async function validateComputedColumn(params: ValidateComputedColumnParams): Promise<ComputedColumnValidation> {
  return request.post<ComputedColumnValidation>(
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

export async function patchColumnOverride(body: ColumnOverridePatchInput): Promise<void> {
  await request.patch("/api/overrides/column", body);
}
