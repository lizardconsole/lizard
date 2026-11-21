"use client";

import { History, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";

export interface ScanNoticesProps {
  error: string | null;
  warnings: string[];
  failures: string[];
  reused: number;
  onRunFresh(): void;
}

interface NoticeListProps {
  heading: string;
  messages: string[];
}

function NoticeList({ heading, messages }: NoticeListProps) {
  if (messages.length === 0) return null;
  return (
    <div className="flex flex-col gap-0.5">
      <p className="text-[13px] flex items-center gap-1.5">
        <TriangleAlert className="size-3.5" /> {heading}
      </p>
      {messages.slice(0, 3).map((m, i) => (
        <p key={i} className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          {m}
        </p>
      ))}
      {messages.length > 3 && (
        <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          …and {messages.length - 3} more
        </p>
      )}
    </div>
  );
}

export function ScanNotices({ error, warnings, failures, reused, onRunFresh }: ScanNoticesProps) {
  return (
    <>
      {reused > 0 && (
        <div className="flex items-center justify-between gap-3 flex-wrap rounded-lg border p-3" style={{ borderColor: "var(--border)" }}>
          <p className="text-[12.5px] flex items-center gap-1.5" style={{ color: "var(--muted-foreground)" }}>
            <History className="size-3.5 shrink-0" /> {reused} {reused === 1 ? "batch was" : "batches were"} answered from an earlier run
            with the same schema and settings, so the model wasn't asked again.
          </p>
          <Button variant="outline" size="sm" onClick={onRunFresh}>
            Ask the model again
          </Button>
        </div>
      )}
      {error && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      <NoticeList
        heading={`${failures.length} ${failures.length === 1 ? "batch" : "batches"} failed — the rest of the scan is unaffected.`}
        messages={failures}
      />
      <NoticeList heading={`${warnings.length} ${warnings.length === 1 ? "note" : "notes"} from the scan`} messages={warnings} />
    </>
  );
}
