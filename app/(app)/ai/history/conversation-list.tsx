"use client";

// Dumb list — each row is a self-contained Conversation that handles its
// own navigation and deletion; this just maps and renders.
import { Conversation } from "./conversation";
import type { ConversationSummary } from "../ai-conversations-store";

export function ConversationList({
  conversations,
  activeId,
  onNavigate,
  onDeleted,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
  onNavigate: () => void;
  onDeleted: (id: string) => void;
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
        <Conversation
          key={c.id}
          conversation={c}
          active={c.id === activeId}
          onNavigate={onNavigate}
          onDeleted={onDeleted}
        />
      ))}
    </div>
  );
}
