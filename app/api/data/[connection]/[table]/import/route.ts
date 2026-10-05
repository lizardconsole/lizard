import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { ok, fail } from "@/lib/api";
import { importRows } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import { CrudError } from "@/lib/errors";
import { readImportRecords, readImportMapping, jsonTooLarge, IMPORT_MAPPING_MAX_BYTES } from "@/lib/imports/readers";
import { IMPORT_JSON_MAX_BYTES } from "@/config";
import type { AbortOptions } from "@/lib/types";

type Params = ParamsProps<ConnectionTableParams>;

const querySchema = z.object({
  format: z.enum(["csv", "ndjson", "json"]),
});

async function* readBytes(
  reader: ReadableStreamDefaultReader<Uint8Array>,
  expectedBytes: number | null,
  { signal }: AbortOptions,
): AsyncGenerator<Uint8Array> {
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (signal.aborted) throw new CrudError("Import cancelled", 499);
    if (done) {
      if (expectedBytes !== null && received < expectedBytes) throw new CrudError("Upload ended before the whole file arrived", 400);
      return;
    }
    received += value.byteLength;
    yield value;
  }
}

async function drain(reader: ReadableStreamDefaultReader<Uint8Array>): Promise<void> {
  try {
    while (!(await reader.read()).done);
  } catch {}
}

export async function POST(req: Request, { params }: Params) {
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  try {
    const { connection, table } = await params;
    const user = await requireConnectionAccess(connection, "write");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const { format } = querySchema.parse({ format: url.searchParams.get("format") });
    const contentLength = req.headers.get("content-length");
    const expectedBytes = contentLength === null ? null : Number(contentLength);
    if (format === "json" && expectedBytes !== null && expectedBytes > IMPORT_JSON_MAX_BYTES + IMPORT_MAPPING_MAX_BYTES) {
      throw jsonTooLarge(IMPORT_JSON_MAX_BYTES);
    }
    if (!req.body) throw new CrudError("Missing file");

    reader = req.body.getReader();
    const bytes = readBytes(reader, Number.isFinite(expectedBytes) ? expectedBytes : null, { signal: req.signal });
    const { mapping, rest } = await readImportMapping(bytes);
    const records = readImportRecords(rest, format, mapping, IMPORT_JSON_MAX_BYTES);
    const targetColumns = [...new Set(Object.values(mapping))];
    const result = await importRows(connection, schema, table, records, targetColumns, { signal: req.signal, actor: user.id });
    return ok(result);
  } catch (e) {
    return fail(e);
  } finally {
    if (reader && !req.signal.aborted) void drain(reader);
  }
}
