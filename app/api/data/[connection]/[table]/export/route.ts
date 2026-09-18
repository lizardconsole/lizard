import { z } from "zod";
import { isRowEstimateKnown } from "@/lib/row-estimate";
import { PassThrough } from "node:stream";
import { Readable } from "node:stream";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { ok, fail } from "@/lib/api";
import { runExport, estimateRowCount, type ExportSpec } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import type { FilterCondition } from "@/lib/data/filters";
import { createExportJob, updateExportJob, getConnection } from "@/lib/metadata/store";
import { exportFilePath } from "@/lib/runtime-paths";
import { registerExportJob, unregisterExportJob } from "@/lib/exports/job-registry";
import { EXPORT_ROW_LIMIT } from "@/config";

type Params = {
  params: Promise<{ connection: string; table: string }>;
};

const bodySchema = z.object({
  format: z.enum(["csv", "json"]),
  rowLimit: z.number().int().positive(),
  columns: z.array(z.string()),
  labelColumns: z.array(z.string()),
  filters: z.array(z.record(z.string(), z.unknown())).optional(),
  combinator: z.enum(["and", "or"]).optional(),
  sort: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).optional(),
  search: z.string().optional(),
});

export async function POST(req: Request, { params }: Params) {
  try {
    const { connection, table } = await params;
    const user = await requireConnectionAccess(connection, "read");
    const url = new URL(req.url);
    const schema = url.searchParams.get("schema") ?? undefined;
    const body = bodySchema.parse(await req.json());

    const spec: ExportSpec = {
      connection,
      schema,
      table,
      format: body.format,
      rowLimit: body.rowLimit,
      columns: body.columns,
      labelColumns: body.labelColumns,
    };
    if (body.filters) spec.filters = body.filters as unknown as FilterCondition[];
    if (body.combinator) spec.combinator = body.combinator;
    if (body.sort !== undefined) spec.sort = body.sort;
    if (body.sortDir !== undefined) spec.sortDir = body.sortDir;
    if (body.search !== undefined) spec.search = body.search;

    const filename = `${schema ? `${schema}.` : ""}${table}.${body.format}`;
    const contentType = body.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";
    const rowEstimate = await estimateRowCount(connection, schema, table);

    if (isRowEstimateKnown(rowEstimate) && rowEstimate <= EXPORT_ROW_LIMIT) {
      const pass = new PassThrough();
      runExport(spec, pass, { signal: req.signal }).then(
        () => pass.end(),
        (e) => pass.destroy(e instanceof Error ? e : new Error(String(e))),
      );
      return new Response(Readable.toWeb(pass) as ReadableStream, {
        headers: {
          "Content-Type": contentType,
          "Content-Disposition": `attachment; filename="${filename}"`,
        },
      });
    }

    const conn = getConnection(connection);
    if (!conn) throw new Error(`Unknown connection: ${connection}`);
    const { connection: _connection, ...jobFields } = spec;
    const job = createExportJob({ ...jobFields, connectionId: conn.id, userId: user.id });
    const filePath = exportFilePath(job.id, body.format);
    updateExportJob(job.id, { status: "running", filePath });

    const controller = new AbortController();
    registerExportJob(job.id, controller);
    void (async () => {
      const fileStream = createWriteStream(filePath);
      try {
        const { rowCount } = await runExport(spec, fileStream, { signal: controller.signal });
        await new Promise<void>((resolve, reject) => {
          fileStream.end((err: unknown) => (err ? reject(err) : resolve()));
        });
        updateExportJob(job.id, { status: "done", rowCount, completed: true });
      } catch (e) {
        fileStream.destroy();
        const cancelled = controller.signal.aborted;
        updateExportJob(job.id, {
          status: cancelled ? "cancelled" : "error",
          error: cancelled ? null : e instanceof Error ? e.message : String(e),
          completed: true,
        });
        await unlink(filePath).catch(() => {});
      } finally {
        unregisterExportJob(job.id);
      }
    })();

    return ok({ jobId: job.id }, { status: 202 });
  } catch (e) {
    return fail(e);
  }
}
