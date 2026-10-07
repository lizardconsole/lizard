"use client";

import { CircleCheck, CircleX, Loader2 } from "lucide-react";
import { useEffect, useRef } from "react";
import { useTick } from "@/hooks/timer";
import { request } from "@/lib/request";
import type { ExportStreamProgress } from "@/lib/exports/streams";
import {
  type ActiveExportStream,
  useActiveExportStreams,
  isExportStreaming,
  updateExportStream,
  removeExportStream,
} from "@/lib/exports/active-streams";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogTitle, DialogFooter } from "@/components/dialog";

const PROGRESS_POLL_MS = 500;

function rowsLabel(rowCount: number): string {
  return `${rowCount.toLocaleString()} ${rowCount === 1 ? "row" : "rows"}`;
}

interface StatusIconProps {
  progress: ExportStreamProgress;
  className: string;
}

function StatusIcon({ progress, className }: StatusIconProps) {
  if (isExportStreaming(progress)) return <Loader2 className={`${className} animate-spin`} />;
  if (progress.status === "done") return <CircleCheck className={className} style={{ color: "var(--success)" }} />;
  return <CircleX className={className} style={progress.status === "error" ? { color: "var(--destructive)" } : undefined} />;
}

function statusMessage(stream: ActiveExportStream): string {
  const { progress, filename } = stream;
  const rows = rowsLabel(progress.rowCount);
  switch (progress.status) {
    case "pending":
      return "Waiting for the download to start…";
    case "streaming":
      return `Streaming ${filename} — ${rows} written`;
    case "done":
      return `Exported ${rows}`;
    case "cancelled":
      return `Export cancelled after ${rows}`;
    case "error":
      return progress.error ?? "Export failed";
  }
}

function cancel(stream: ActiveExportStream) {
  request.del(`/api/exports/${stream.token}`).catch(() => {});
  updateExportStream(stream.token, { progress: { ...stream.progress, status: "cancelled" } });
}

interface ExportStreamDialogProps {
  stream: ActiveExportStream;
}

function ExportStreamDialog({ stream }: ExportStreamDialogProps) {
  const streaming = isExportStreaming(stream.progress);
  const hide = () => updateExportStream(stream.token, { hidden: true });
  const close = () => removeExportStream(stream.token);

  return (
    <Dialog open onOpenChange={(v) => !v && (streaming ? hide() : close())}>
      <DialogContent className="flex flex-col gap-3" style={{ width: 520, maxWidth: "95vw" }}>
        <DialogTitle>Export — {stream.filename}</DialogTitle>
        <div className="flex flex-col items-center gap-2 py-8 text-[13px] text-center" style={{ color: "var(--muted-foreground)" }}>
          <StatusIcon progress={stream.progress} className="size-5" />
          <span className="tabular-nums">{statusMessage(stream)}</span>
          {stream.progress.status === "streaming" && (
            <span className="text-[12px]">You can hide this dialog — the download keeps going.</span>
          )}
        </div>
        <DialogFooter>
          {streaming ? (
            <>
              <Button variant="destructive" onClick={() => cancel(stream)}>
                Cancel export
              </Button>
              <Button variant="secondary" onClick={hide}>
                Hide
              </Button>
            </>
          ) : (
            <Button variant="secondary" onClick={close}>
              Close
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ExportStreams() {
  const streams = useActiveExportStreams();
  const anyStreaming = streams.some((s) => isExportStreaming(s.progress));
  const inFlight = useRef(new Set<string>());
  const unmounted = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    unmounted.current = controller;
    return () => controller.abort();
  }, []);

  useTick(
    () => {
      const signal = unmounted.current?.signal;
      if (!signal) return;
      for (const s of streams) {
        if (!isExportStreaming(s.progress) || inFlight.current.has(s.token)) continue;
        inFlight.current.add(s.token);
        request<ExportStreamProgress>(`/api/exports/${s.token}`, { signal })
          .then(
            (progress) => updateExportStream(s.token, { progress }),
            (e) => {
              if (e instanceof DOMException && e.name === "AbortError") return;
              updateExportStream(s.token, {
                progress: { status: "error", rowCount: s.progress.rowCount, error: e instanceof Error ? e.message : "Export failed" },
              });
            },
          )
          .finally(() => inFlight.current.delete(s.token));
      }
    },
    anyStreaming ? PROGRESS_POLL_MS : null,
  );

  const hidden = streams.filter((s) => s.hidden);

  return (
    <>
      {streams
        .filter((s) => !s.hidden)
        .map((s) => (
          <ExportStreamDialog key={s.token} stream={s} />
        ))}
      {hidden.length > 0 && (
        <div className="fixed bottom-4 right-4 z-40 flex flex-col items-end gap-2">
          {hidden.map((s) => (
            <Button
              key={s.token}
              variant="secondary"
              className="shadow-md"
              title="Show export progress"
              onClick={() => updateExportStream(s.token, { hidden: false })}
            >
              <StatusIcon progress={s.progress} className="size-3.5" />
              <span className="max-w-56 truncate">{s.filename}</span>
              <span className="tabular-nums" style={{ color: "var(--muted-foreground)" }}>
                {rowsLabel(s.progress.rowCount)}
              </span>
            </Button>
          ))}
        </div>
      )}
    </>
  );
}
