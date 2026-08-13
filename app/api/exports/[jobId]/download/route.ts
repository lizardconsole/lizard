import { createReadStream, existsSync } from "node:fs";
import { unlink } from "node:fs/promises";
import { Readable } from "node:stream";
import { fail } from "@/lib/api";
import { AuthError, requireConnectionAccess } from "@/lib/auth/session";
import { getExportJob, getConnection, updateExportJob } from "@/lib/metadata/store";

type Params = { params: Promise<{ jobId: string }> };

export async function GET(_req: Request, { params }: Params) {
  try {
    const { jobId } = await params;
    const job = getExportJob(jobId);
    if (!job) throw new AuthError("Not found", 404);
    const conn = getConnection(job.connectionId);
    if (!conn) throw new AuthError("Not found", 404);
    await requireConnectionAccess(conn.name, "read");

    if (job.status !== "done" || !job.filePath || !existsSync(job.filePath)) {
      throw new AuthError("Export not ready", 404);
    }

    const filename = `${job.schema ? `${job.schema}.` : ""}${job.table}.${job.format}`;
    const contentType = job.format === "csv" ? "text/csv; charset=utf-8" : "application/json; charset=utf-8";
    const filePath = job.filePath;
    const stream = createReadStream(filePath);

    // Deleted once handed off to the response rather than waiting to confirm
    // the client received every byte — a failed/interrupted download is rare
    // and the job row (kept until the next TTL sweep) lets the user re-export;
    // trying to hook "fully flushed" precisely isn't worth the complexity.
    // Async unlink, not unlinkSync: a synchronous fs call here would block
    // the event loop for every other concurrent request on this process —
    // exactly the kind of blocking this whole feature exists to avoid.
    stream.on("close", () => {
      void unlink(filePath).catch(() => {
        /* already gone */
      });
      updateExportJob(jobId, { filePath: null });
    });

    return new Response(Readable.toWeb(stream) as ReadableStream, {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `attachment; filename="${filename}"`,
      },
    });
  } catch (e) {
    return fail(e);
  }
}
