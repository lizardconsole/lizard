"use client";

import { useRef, useState } from "react";
import { toast } from "sonner";
import { AlertTriangle, DatabaseBackup, Download, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { config } from "@/config/client";
import { startBrowserDownload } from "@/lib/exports/download";
import { request } from "@/lib/request";
import { useRequireAccess } from "@/hooks/require-access";
import { useAuth } from "@/components/auth-context";
import type { RestoreResult } from "@/lib/backup/restore";

const BACKUP_URL = "/api/settings/backup";

export function BackupClient() {
  const { isAdmin, loading } = useAuth();
  const fileInput = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [restoring, setRestoring] = useState(false);

  useRequireAccess(isAdmin && config.features.backup, { loading, fallback: "/settings/connections" });

  async function download() {
    try {
      await request.post(`${BACKUP_URL}/download`);
      startBrowserDownload(BACKUP_URL, "");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Couldn't start the download");
    }
  }

  async function restore(selected: File) {
    setRestoring(true);
    setProgress(0);
    try {
      for await (const update of request.post.progress<RestoreResult>(BACKUP_URL, selected, {
        headers: { "Content-Type": "application/gzip" },
      })) {
        if (update.type === "upload" && update.total > 0) setProgress(Math.round((update.loaded / update.total) * 100));
        if (update.type === "done") {
          toast.success(`Restored ${update.body.inserted.toLocaleString()} rows, skipped ${update.body.skipped.toLocaleString()}.`);
        }
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Restore failed");
    } finally {
      setRestoring(false);
      setProgress(null);
      setFile(null);
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold flex items-center gap-2">
          <DatabaseBackup className="size-5 text-primary" /> Backup & Restore
        </h2>
        <p className="text-[13px] text-muted-foreground mt-0.5">
          Export Lizard's entire metadata database as a gzipped NDJSON stream, or restore one. Your connected databases are never touched.
        </p>
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="p-4 gap-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Download className="size-4 text-muted-foreground" /> Export
          </h3>
          <p className="text-[13px] text-muted-foreground">
            Streams every row of every table (users, connections, dashboards, audit log, history…) as one{" "}
            <code className="text-[12px]">{`["table", {…}]`}</code> array per line.
          </p>
          <div>
            <Button onClick={download}>
              <Download className="size-4 mr-1.5" /> Download backup
            </Button>
          </div>
        </Card>

        <Card className="p-4 gap-3">
          <h3 className="text-sm font-semibold flex items-center gap-2">
            <Upload className="size-4 text-muted-foreground" /> Restore
          </h3>
          <p className="text-[13px] text-muted-foreground">
            Merges a backup file (.gzip) into the current metadata. Rows that already exist or can't be inserted are skipped.
          </p>
          <div>
            <input
              ref={fileInput}
              type="file"
              accept=".gzip,application/gzip"
              className="hidden"
              onChange={(e) => {
                setFile(e.target.files?.[0] ?? null);
                e.target.value = "";
              }}
            />
            <Button variant="outline" disabled={restoring} onClick={() => fileInput.current?.click()}>
              {restoring ? <Loader2 className="size-4 mr-1.5 animate-spin" /> : <Upload className="size-4 mr-1.5" />}
              {restoring ? (progress === null || progress >= 100 ? "Restoring…" : `Uploading ${progress}%`) : "Choose backup file"}
            </Button>
          </div>
        </Card>
      </div>

      <div className="flex items-start gap-3 p-3.5 rounded-lg border border-amber-500/20 bg-amber-500/5 text-amber-900 dark:text-amber-200">
        <AlertTriangle className="size-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
        <div className="text-[12.5px] leading-relaxed">
          <span className="font-semibold">Treat backup files as secrets: </span>
          they contain password hashes and encrypted connection credentials. Passwords are copied as stored. If{" "}
          <code>LIZARD_ENCRYPTION_KEY</code> differs from the one that made the backup, they can't be read and must be re-entered.
        </div>
      </div>

      <ConfirmDialog
        open={file !== null}
        onOpenChange={(open) => !open && setFile(null)}
        title="Restore from backup?"
        description={`Rows from ${file?.name ?? "the backup"} will be added to Lizard's metadata. Existing rows with the same keys are kept as they are.`}
        confirmLabel="Restore"
        destructive={false}
        pendingLabel="Restoring…"
        pending={restoring}
        onConfirm={() => file && restore(file)}
      />
    </div>
  );
}
