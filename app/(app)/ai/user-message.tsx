"use client";

// The right-side "you asked" message. No longer a click-to-select control —
// there's no single "active" turn anymore, every turn renders inline in the
// transcript — so this is display-only; actions (expand/edit/rerun) live on
// the AI message below it, since that's the side that owns the SQL.
import type { Turn } from "./use-ai-conversation";

export function UserMessage({ turn }: { turn: Turn }) {
  return (
    <div className="flex justify-end">
      <div className="flex min-w-0 max-w-[85%] items-center gap-1.5 rounded-4xl rounded-br bg-muted px-3 py-1.5 text-[12.5px]">
        <span className="min-w-0 truncate">{turn.question}</span>
      </div>
    </div>
  );
}
