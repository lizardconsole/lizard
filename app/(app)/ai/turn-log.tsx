"use client";

// The compact scrolling Q&A log between the preview pane and the pinned SQL
// strip — one line per turn, click to make it the active one shown above.
// Deliberately not a full transcript: every turn's plan/result already lives
// in memory for the session, so switching is instant and needs no re-fetch.
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Turn } from "@/app/(app)/ai/use-ai-conversation";

export function TurnLog({
  turns,
  activeId,
  onSelect,
}: {
  turns: Turn[];
  activeId: number | null;
  onSelect: (id: number) => void;
}) {
  if (turns.length === 0) return null;

  return (
    <div
      className="shrink-0 max-h-36 overflow-y-auto scrollbar-thin border-t px-2 py-1.5"
      style={{ borderColor: "var(--border)" }}
    >
      {turns.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="sm"
          onClick={() => onSelect(t.id)}
          className={cn(
            "w-full h-auto justify-start text-left px-2 py-1 text-[12.5px] truncate font-normal",
            t.id === activeId && "bg-muted",
          )}
        >
          <span style={{ color: "var(--primary)" }}>›</span> {t.question}
          <span className="ml-2" style={{ color: "var(--muted-foreground-faint)" }}>
            {t.running
              ? "running…"
              : t.error
                ? "error"
                : t.result
                  ? `${t.result.rowCount.toLocaleString()} rows`
                  : ""}
          </span>
        </Button>
      ))}
    </div>
  );
}
