"use client";

import { useState } from "react";
import { Code2, Loader2, Play, Sparkles } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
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
          <div className="mt-1.5 flex items-center gap-1 -ml-1">
            <Button
              variant="ghost"
              size="sm"
              aria-label="Show query"
              onClick={() => setDialogOpen(true)}
              className="h-7 min-w-0 flex-1 justify-start gap-1.5 px-2 font-normal"
            >
              <SqlCode sql={turn.plan.sql} singleLine className="min-w-0 flex-1 text-left text-[11.5px]" />
              <Code2 className="size-3.5 shrink-0 opacity-70" />
            </Button>
            <Tooltip>
              <TooltipTrigger
                render={
                  <Button
                    variant="ghost"
                    size="sm"
                    aria-label="Run query"
                    disabled={turn.running}
                    onClick={(e) => {
                      e.stopPropagation();
                      onRun(turn.plan!.sql);
                    }}
                    className="size-7 shrink-0 p-0 text-muted-foreground hover:text-foreground"
                  >
                    {turn.running || turn.queryRunning ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Play className="size-3.5" />
                    )}
                  </Button>
                }
              />
              <TooltipContent side="top">Re-run query</TooltipContent>
            </Tooltip>
          </div>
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
