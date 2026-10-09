"use client";

import { Loader2 } from "lucide-react";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { RestoreResult } from "@/lib/backup/restore";

export type RestoreOutcome = { status: "done"; result: RestoreResult } | { status: "failed"; message: string; uncertain: boolean };

export interface RestoreDialogProps {
  file: File | null;
  restoring: boolean;
  progress: number | null;
  outcome: RestoreOutcome | null;
  onConfirm(): void;
  onClose(): void;
}

interface DoneViewProps {
  result: RestoreResult;
}

function DoneView({ result }: DoneViewProps) {
  const tables = Object.entries(result.tables).filter(([, count]) => count > 0);
  const ignoredTables = Object.entries(result.ignored.tables).map(([table, count]) => `${table} (${count.toLocaleString()} rows)`);
  const ignoredColumns = Object.entries(result.ignored.columns).map(([table, columns]) => `${table}: ${columns.join(", ")}`);
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>Restore complete</AlertDialogTitle>
        <AlertDialogDescription>
          {result.total.toLocaleString()} rows restored. Everyone was signed out, including you.
        </AlertDialogDescription>
      </AlertDialogHeader>
      <ul className="max-h-72 space-y-1 overflow-y-auto text-[13px]">
        {tables.map(([table, count]) => (
          <li key={table} className="flex justify-between gap-4">
            <span>{table}</span>
            <span className="tabular-nums text-muted-foreground">{count.toLocaleString()}</span>
          </li>
        ))}
      </ul>
      {!result.verified && (
        <p className="text-[13px] text-amber-700 dark:text-amber-300">
          This file has no manifest, so its completeness couldn't be verified.
        </p>
      )}
      {ignoredTables.length > 0 && (
        <p className="text-[13px] text-muted-foreground">Ignored tables not in this version: {ignoredTables.join(", ")}</p>
      )}
      {ignoredColumns.length > 0 && (
        <p className="text-[13px] text-muted-foreground">Ignored columns not in this version: {ignoredColumns.join("; ")}</p>
      )}
      <AlertDialogFooter>
        <AlertDialogCancel>Sign in again</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  );
}

interface FailedViewProps {
  message: string;
  uncertain: boolean;
}

function FailedView({ message, uncertain }: FailedViewProps) {
  return (
    <>
      <AlertDialogHeader>
        <AlertDialogTitle>{uncertain ? "Restore result unknown" : "Restore failed"}</AlertDialogTitle>
        <AlertDialogDescription>
          {uncertain
            ? "The connection was lost before the server replied, so the restore may have completed. Sign in again and check before retrying."
            : "Nothing was changed."}
        </AlertDialogDescription>
      </AlertDialogHeader>
      <pre className="max-h-72 overflow-y-auto whitespace-pre-wrap break-words text-[13px] text-destructive">{message}</pre>
      <AlertDialogFooter>
        <AlertDialogCancel>Close</AlertDialogCancel>
      </AlertDialogFooter>
    </>
  );
}

export function RestoreDialog({ file, restoring, progress, outcome, onConfirm, onClose }: RestoreDialogProps) {
  const uploading = progress !== null && progress < 100;
  return (
    <AlertDialog open={file !== null} onOpenChange={(open) => !open && !restoring && onClose()}>
      <AlertDialogContent className="data-[size=default]:sm:max-w-2xl">
        {outcome?.status === "done" && <DoneView result={outcome.result} />}
        {outcome?.status === "failed" && <FailedView message={outcome.message} uncertain={outcome.uncertain} />}
        {!outcome && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle>Replace all data with this backup?</AlertDialogTitle>
              <AlertDialogDescription>
                Everything currently in Lizard's metadata will be replaced by {file?.name ?? "the backup"}. It is all or nothing: if
                anything can't be restored exactly, nothing changes. Everyone will be signed out afterwards, including you.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={restoring}>Cancel</AlertDialogCancel>
              <AlertDialogAction variant="destructive" disabled={restoring} onClick={onConfirm}>
                {restoring && <Loader2 className="size-4 mr-1.5 animate-spin" />}
                {restoring ? (uploading ? `Uploading ${progress}%` : "Restoring…") : "Replace everything"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );
}
