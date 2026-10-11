import { NextResponse } from "next/server";
import { format } from "date-fns";
import { handler } from "@/lib/handler";
import { APP_NAME } from "@/lib/brand";
import { CrudError } from "@/lib/errors";
import { toStream } from "@/lib/backup/export";
import { restoreBackup } from "@/lib/backup/restore";
import { requireBackupAdmin } from "./access";

function backupFilename(): string {
  return `${APP_NAME.toLowerCase()}-${format(new Date(), "yyyy-MM-dd-HHmmss")}.gzip`;
}

export const GET = handler(async function GET(req) {
  await requireBackupAdmin();
  return new NextResponse(toStream(req.signal), {
    headers: {
      "Content-Type": "application/gzip",
      "Content-Disposition": `attachment; filename="${backupFilename()}"`,
      "Cache-Control": "no-store",
    },
  });
});

export const POST = handler(async function POST(req) {
  await requireBackupAdmin();
  if (!req.body) throw new CrudError("Missing file");
  return restoreBackup(req.body, req.signal);
});
