"use client";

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
