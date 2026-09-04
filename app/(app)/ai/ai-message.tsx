"use client";

// The left-side AI response. Nothing renders here until there's actually
// something to say (a plan or an error) — the "thinking" status lives as a
// transient indicator near the composer instead (see composer.tsx's trace
// prop), not baked into this message permanently. Once there's a plan, this
// is the explanation plus one control — a truncated, syntax-highlighted
// single-line SQL preview with the "Show query" icon at its end, together
// acting as one button that opens a dialog with the full SQL (view/edit/run/
// close all in one place; see sql-preview.tsx).
import { useState } from "react";
import { Code2, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/dialog";
import { SqlCode } from "@/components/ui/sql-editor";
import { SqlPreview } from "./sql-preview";
import type { Turn } from "./use-ai-conversation";

export interface AiMessageProps {
  turn: Turn;
  onRun: (sql: string) => Promise<void>;
  onStop: () => void;
}

export function AiMessage({ turn, onRun, onStop }: AiMessageProps) {
  const [dialogOpen, setDialogOpen] = useState(false);

  if (!turn.plan && !turn.error) return null;

  const handleRun = async (sql: string) => {
    await onRun(sql);
    setDialogOpen(false);
  };

  return (
    <div className="flex items-start gap-2">
      <div
        className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full"
        style={{ background: "var(--primary-soft)" }}
      >
        <Sparkles className="size-3" style={{ color: "var(--primary)" }} />
      </div>
      <div
        className="max-w-[85%] rounded-4xl border bg-card px-3 py-2 text-[12.5px] rounded-tl"
        style={{ borderColor: "var(--border)" }}
      >
        {turn.plan && <p style={{ color: "var(--muted-foreground)" }}>{turn.plan.explanation}</p>}
        {turn.error && (
          <p className="mt-1" style={{ color: "var(--destructive)" }}>
            {turn.error.includes("Forbidden") || turn.error.includes("Only SELECT") ? "Blocked by SQL Guard: " : ""}
            {turn.error}
          </p>
        )}
        {turn.plan && (
          <Button
            variant="ghost"
            size="sm"
            aria-label="Show query"
            onClick={() => setDialogOpen(true)}
            className="mt-1.5 w-full min-w-0 justify-start gap-1.5 px-1.5 -ml-2"
          >
            <SqlCode sql={turn.plan.sql} singleLine className="min-w-0 flex-1 text-left text-[11.5px]" />
            <Code2 className="size-3.5 shrink-0" />
          </Button>
        )}
      </div>
      {turn.plan && (
        <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
          <DialogContent className="w-full max-w-2xl sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Query</DialogTitle>
            </DialogHeader>
            <SqlPreview
              key={dialogOpen ? "open" : "closed"}
              plan={turn.plan}
              running={turn.running}
              onRun={handleRun}
              onStop={onStop}
            />
          </DialogContent>
        </Dialog>
      )}
    </div>
  );
}
