"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { Turn } from "./use-ai-conversation";
import { useScrollToLatest } from "./use-scroll-to-latest";

export function TurnLog({
  turns,
  activeId,
  onSelect,
}: {
  turns: Turn[];
  activeId: number | null;
  onSelect: (id: number) => void;
}) {
  // New turns append to the end (newest bubble at the bottom, chat-style) —
  // keep that bubble in view instead of leaving the scroll position wherever
  // it was when a follow-up question comes in.
  const scrollRef = useScrollToLatest<HTMLDivElement>(turns[turns.length - 1]?.id);

  if (turns.length === 0) return null;

  return (
    <div ref={scrollRef} className="shrink-0 max-h-20 overflow-y-auto scrollbar-thin px-3 py-1.5 flex flex-col items-end gap-1">
      {turns.map((t) => (
        <Button
          key={t.id}
          variant="ghost"
          size="sm"
          onClick={() => onSelect(t.id)}
          className={cn(
            "h-auto max-w-[85%] shrink-0 cursor-pointer justify-start truncate rounded-2xl rounded-br-md px-3 py-1.5 text-left text-[12.5px] font-normal",
            t.id === activeId ? "bg-primary-soft text-primary hover:bg-primary-soft hover:text-primary" : "bg-muted",
          )}
        >
          {t.question}
          <span className="ml-2" style={{ color: "var(--muted-foreground-faint)" }}>
            {t.running ? "running…" : t.error ? "error" : t.result ? `${t.result.rowCount.toLocaleString()} rows` : ""}
          </span>
        </Button>
      ))}
    </div>
  );
}
