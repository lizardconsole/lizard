import { format } from "date-fns";
import { ok, fail } from "@/lib/api";
import { APP_NAME } from "@/lib/brand";
import { CrudError } from "@/lib/errors";
import { toStream } from "@/lib/backup/export";
import { restoreBackup } from "@/lib/backup/restore";
import { requireBackupAdmin } from "./access";

function backupFilename(): string {
  return `${APP_NAME.toLowerCase()}-${format(new Date(), "yyyy-MM-dd-HHmmss")}.gzip`;
}

export async function GET(req: Request) {
  try {
    await requireBackupAdmin();
    return new Response(toStream(req.signal), {
      headers: {
        "Content-Type": "application/gzip",
        "Content-Disposition": `attachment; filename="${backupFilename()}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    return fail(e);
  }
}

export async function POST(req: Request) {
  try {
    await requireBackupAdmin();
    if (!req.body) throw new CrudError("Missing file");
    return ok(await restoreBackup(req.body, req.signal));
  } catch (e) {
    return fail(e);
  }
}
