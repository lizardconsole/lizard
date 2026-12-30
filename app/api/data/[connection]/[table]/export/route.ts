import type { ConnectionTableParams, ParamsProps } from "@/lib/types/route";
import { z } from "zod";
import { PassThrough, Readable } from "node:stream";
import { createBody, createParams, createSearchParams, handler } from "@/lib/handler";
import { runExport } from "@/app/api/data/crud";
import type { ExportSpec } from "@/app/api/data/types";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { readFeatureFlags } from "@/lib/flags";
import type { FilterCondition } from "@/lib/data/filters";
import { createExportStream, claimExportStream, reportExportProgress, finishExportStream } from "@/lib/exports/streams";

type Params = ParamsProps<ConnectionTableParams>;

const bodySchema = z.object({
  format: z.enum(["csv", "json"]),
  rowLimit: z.number().int().positive().optional(),
  columns: z.array(z.string()),
  labelColumns: z.array(z.string()),
  filters: z.array(z.record(z.string(), z.unknown())).optional(),
  combinator: z.enum(["and", "or"]).optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  search: z.string().optional(),
});

export async function GET(req: Request, { params }: Params) {
  try {
    const { connection } = await params;
    const user = await permission.connection(connection, "read");
    const token = new URL(req.url).searchParams.get("token") ?? "";
    const claimed = await claimExportStream(token, user.id);
    if (!claimed || claimed.spec.connection !== connection) throw new AuthError("Export link expired", 404);

    const { spec } = claimed;
    const signal = AbortSignal.any([req.signal, claimed.signal]);
    const filename = `${spec.schema ? `${spec.schema}.` : ""}${spec.table}.${spec.format}`;
    const contentType = spec.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";
    const pass = new PassThrough();
    runExport(spec, pass, { signal, onProgress: (rowCount) => reportExportProgress(token, rowCount) }).then(
      () => {
        pass.end();
        finishExportStream(token, { cancelled: false });
      },
      (e) => {
        pass.destroy(e instanceof Error ? e : new Error(String(e)));
        finishExportStream(token, { cancelled: signal.aborted, error: e });
      },
    );
    return new Response(Readable.toWeb(pass) as ReadableStream, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch {
    return new Response(null, { status: 204 });
  }
}

const getQuery = createSearchParams({ schema: z.string().nullable().default(null) });
const getBody = createBody(bodySchema);
const getRouteParams = createParams({ connection: z.string(), table: z.string() });

export const POST = handler(getQuery, getBody, getRouteParams, async function POST(req, { schema }, body, { connection, table }) {
  const user = await permission.connection(connection, "read");
  if (!readFeatureFlags().export) throw new AuthError("Export is not enabled", 403);
  const spec: ExportSpec = {
    connection,
    schema,
    table,
    format: body.format,
    columns: body.columns,
    labelColumns: body.labelColumns,
  };
  if (body.rowLimit !== undefined) spec.rowLimit = body.rowLimit;
  if (body.filters) spec.filters = body.filters as unknown as FilterCondition[];
  if (body.combinator) spec.combinator = body.combinator;
  if (body.sort !== undefined) spec.sort = body.sort;
  if (body.sortDir !== undefined) spec.sortDir = body.sortDir;
  if (body.search !== undefined) spec.search = body.search;

  const token = await createExportStream(spec, user.id);
  const url = new URL(req.url);
  url.searchParams.set("token", token);
  return { token, downloadUrl: `${url.pathname}${url.search}` };
});
