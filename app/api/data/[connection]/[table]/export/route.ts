import { z } from "zod";
import { PassThrough } from "node:stream";
import { Readable } from "node:stream";
import { createWriteStream } from "node:fs";
import { unlink } from "node:fs/promises";
import { join } from "node:path";
import { ok, fail } from "@/lib/api";
import { runExport, estimateRowCount, type ExportSpec } from "@/app/api/data/crud";
import { requireConnectionAccess } from "@/lib/auth/session";
import { createExportJob, updateExportJob, exportsDir, getConnection } from "@/lib/metadata/store";
import { registerExportJob, unregisterExportJob } from "@/lib/exports/job-registry";
import { EXPORT_ROW_LIMIT } from "@/config";

type Params = {
  params: Promise<{ connection: string; table: string }>;
};

// Loosely validated on purpose, matching every other filters-bearing route in
// this app (see app/api/data/[connection]/[table]/route.ts's GET): the real
// safety boundary is buildFilterClause's parameterization downstream, not
// request validation modeling FilterCondition's exact shape here too.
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

// A dialog now drives this (format/limit/columns/related-label choices), so
// it's a POST with a body instead of a plain <a href download> link.
//
// Direct vs queued is decided here off the table's cached rowEstimate — the
// same cheap signal listRows/mongoListRows already trust for their own
// count-vs-estimate branch (see estimateRowCount). Direct exports still
// stream (no more buffering the whole result into one string first); queued
// ones hand back a job id immediately and write to a temp file in the
// background — see lib/metadata/store.ts's export_jobs functions and the
// sibling status/download routes under app/api/exports/[jobId]/.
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
      filters: body.filters as ExportSpec["filters"],
      combinator: body.combinator,
      sort: body.sort,
      sortDir: body.sortDir,
      search: body.search,
    };

    const filename = `${schema ? `${schema}.` : ""}${table}.${body.format}`;
    const contentType = body.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";
    const rowEstimate = await estimateRowCount(connection, schema, table);

    if (rowEstimate <= EXPORT_ROW_LIMIT) {
      // Direct: PassThrough bridges runExport's Node WritableStream side to
      // the Web ReadableStream a Response body needs — runExport writes into
      // it as rows arrive, the response streams them out concurrently, so
      // headers go out immediately rather than waiting on the whole export.
      // That does mean truncation can't be reported via a response header
      // the way the old buffered version did (headers are already sent by
      // the time the row count is known) — acceptable here because the
      // direct path only runs when the *whole table* fits under
      // EXPORT_ROW_LIMIT, so hitting the cap this way would mean the cached
      // estimate was stale, not the common case this feature targets. The
      // queued path below reports its own row_count/row_limit via job status.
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
    const job = createExportJob({
      connectionId: conn.id,
      schema,
      table,
      format: body.format,
      rowLimit: spec.rowLimit,
      columns: spec.columns,
      labelColumns: spec.labelColumns,
      filters: spec.filters,
      combinator: spec.combinator,
      sort: spec.sort,
      sortDir: spec.sortDir,
      search: spec.search,
      userId: user.id,
    });
    const filePath = join(/*turbopackIgnore: true*/ exportsDir(), `${job.id}.${body.format}`);
    updateExportJob(job.id, { status: "running", filePath });

    // Detached on purpose: the request returns the job id immediately, the
    // export keeps running after the response is sent. Not tied to
    // req.signal (the request that started it is already over) — its own
    // controller is registered instead, so a user-initiated cancel (see
    // app/api/exports/[jobId]/cancel/route.ts) can reach it directly, the
    // same client.cancel() mechanism req.signal drives elsewhere. An
    // abandoned job nobody cancels is still reclaimed by pruneExportJobs'
    // TTL sweep.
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
        // A partial file from a failed/cancelled export isn't worth keeping
        // around until the next TTL sweep — clean it up now.
        await unlink(filePath).catch(() => {});
      } finally {
        unregisterExportJob(job.id);
      }
    })();

    return ok({ jobId: job.id }, { status: 202 });
  } catch (e) {
    if (e instanceof z.ZodError) {
      return fail(new Error(e.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")));
    }
    return fail(e);
  }
}
