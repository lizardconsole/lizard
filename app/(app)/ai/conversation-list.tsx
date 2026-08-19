"use client";

import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import type { ConversationSummary } from "./ai-conversations-store";

export function ConversationList({
  conversations,
  activeId,
  onSelect,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
  onSelect: (id: string) => void;
}) {
  if (conversations.length === 0) {
    return (
      <p className="text-[12.5px] py-6 text-center" style={{ color: "var(--muted-foreground-faint)" }}>
        Nothing asked yet.
      </p>
    );
  }
  return (
    <div className="space-y-0.5">
      {conversations.map((c) => (
        <Button
          key={c.id}
          variant="ghost"
          onClick={() => onSelect(c.id)}
          className={cn(
            "w-full h-auto flex-col items-start justify-start text-left px-2 py-1.5 font-normal",
            c.id === activeId && "bg-muted",
          )}
        >
          <div className="flex items-center gap-1.5 mb-0.5 w-full">
            <span
              className="text-[10.5px] font-semibold uppercase tracking-wider truncate"
              style={{ color: "var(--muted-foreground-faint)" }}
            >
              {c.scope.join(", ")}
            </span>
          </div>
          <div className="text-[12.5px] truncate w-full">{c.title}</div>
        </Button>
      ))}
    </div>
  );
}
