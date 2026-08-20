"use client";

// One row in the History drawer — owns its own navigation (a real Link to
// its conversation, not a synthetic onSelect the list has to wire up) and
// its own deletion (confirm, remove from storage, and if it was the one
// currently open, leave that dead URL for the bare /ai route instead of
// stranding the user on a conversation that no longer exists).
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useConfirm } from "@/hooks/alert";
import { cn } from "@/lib/utils";
import { deleteConversation, type ConversationSummary } from "../ai-conversations-store";

export function Conversation({
  conversation,
  active,
  onNavigate,
  onDeleted,
}: {
  conversation: ConversationSummary;
  active: boolean;
  // Purely so the drawer can close itself on click — the navigation itself
  // is the Link below, not something the parent orchestrates.
  onNavigate: () => void;
  // Lets the list drop this row from its own state; deletion itself already
  // happened by the time this fires.
  onDeleted: (id: string) => void;
}) {
  const router = useRouter();
  const confirmDelete = useConfirm({ confirmLabel: "Delete" });

  const handleDelete = async () => {
    if (!(await confirmDelete(`Delete "${conversation.title}"?`, { description: "This can't be undone." }))) return;
    deleteConversation(conversation.id);
    onDeleted(conversation.id);
    if (active) router.push("/ai");
  };

  return (
    <div className="group relative">
      <Link
        href={`/ai/${conversation.id}`}
        onClick={onNavigate}
        className={cn("block w-full rounded-lg px-2 py-1.5 pr-8 text-left hover:bg-muted", active && "bg-muted")}
      >
        <div className="flex items-center gap-1.5 mb-0.5 w-full">
          <span
            className="text-[10.5px] font-semibold uppercase tracking-wider truncate"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            {conversation.scope.join(", ")}
          </span>
        </div>
        <div className="text-[12.5px] truncate w-full">{conversation.title}</div>
      </Link>
      <Button
        variant="destructive"
        size="icon-xs"
        aria-label={`Delete "${conversation.title}"`}
        onClick={handleDelete}
        className="absolute right-1.5 top-1.5 opacity-0 transition-opacity group-hover:opacity-100"
      >
        <Trash2 className="size-3.5" />
      </Button>
    </div>
  );
}
