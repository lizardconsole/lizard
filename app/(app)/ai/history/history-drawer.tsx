"use client";

import { useEffect, useState } from "react";
import { Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription } from "@/components/ui/sheet";
import { ConversationList } from "./conversation-list";
import { listConversations, type ConversationSummary } from "../ai-conversations-store";

interface HistoryDrawerProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  activeId: string | null;
}

export function HistoryDrawer({ open, onOpenChange, activeId }: HistoryDrawerProps) {
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);

  useEffect(() => {
    if (!open) return;
    let active = true;
    listConversations()
      .then((list) => active && setConversations(list))
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [open]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent className="flex flex-col">
        <SheetHeader>
          <SheetTitle>History</SheetTitle>
          <SheetDescription>Past conversations — picking one reopens it and re-runs its last query.</SheetDescription>
        </SheetHeader>
        <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin px-4 pb-4">
          <ConversationList
            conversations={conversations}
            activeId={activeId}
            onNavigate={() => onOpenChange(false)}
            onDeleted={(id) => setConversations((cs) => cs.filter((c) => c.id !== id))}
          />
        </div>
      </SheetContent>
    </Sheet>
  );
}
