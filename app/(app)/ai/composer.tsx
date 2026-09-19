"use client";

import { useRef, useState, type ReactNode } from "react";
import { ArrowUp, Loader2, Sparkles } from "lucide-react";
import { InputGroupTextarea } from "@/components/ui/input-group";
import { cn } from "@/lib/utils";

export interface ComposerProps {
  disabled: boolean;
  busy: boolean;
  onAsk: (question: string) => void;
  onStop: () => void;
  onNewConversation: () => void;
  history: string[];
  traces?: ReactNode | undefined;
  settings: ReactNode;
}

export function Composer({
  disabled,
  busy,
  onAsk,
  onStop,
  onNewConversation,
  history,
  traces,
  settings,
}: ComposerProps) {
  const [question, setQuestion] = useState("");
  const [historyIndex, setHistoryIndex] = useState<number | null>(null);
  const draftRef = useRef("");

  const submit = (fresh: boolean) => {
    const q = question.trim();
    if (!q || disabled) return;
    setQuestion("");
    setHistoryIndex(null);
    if (fresh) onNewConversation();
    onAsk(q);
  };

  return (
    <div className="shrink-0 flex flex-col items-center gap-1.5 px-3 pb-3 pt-1.5">
      <div className="w-full max-w-3xl px-1 flex items-center justify-between gap-2 min-h-7">
        <div className="flex items-center min-w-0 flex-1">{traces}</div>
        <div className="ml-auto flex items-center shrink-0">{settings}</div>
      </div>
      <div
        className="flex w-full max-w-3xl items-center gap-2 rounded-[50px] border bg-card py-1.5 pr-1.5 pl-4 shadow-lg"
        style={{ borderColor: "var(--border)" }}
      >
        <Sparkles className="size-4 shrink-0" style={{ color: "var(--primary)" }} />
        <InputGroupTextarea
          autoFocus
          rows={1}
          className="min-h-0 max-h-40 flex-1 resize-none border-0 bg-transparent px-0 py-1.5 shadow-none outline-none focus-visible:ring-0"
          placeholder={disabled ? "Pick a connection to ask about…" : "Ask a follow-up…"}
          value={question}
          onChange={(e) => {
            setHistoryIndex(null);
            setQuestion(e.target.value);
          }}
          onKeyDown={(e) => {
            const el = e.currentTarget;
            if (e.key === "ArrowUp" && !e.shiftKey && el.selectionStart === 0 && el.selectionEnd === 0) {
              if (history.length === 0) return;
              e.preventDefault();
              if (historyIndex === null) draftRef.current = question;
              const next = historyIndex === null ? 0 : Math.min(historyIndex + 1, history.length - 1);
              setHistoryIndex(next);
              setQuestion(history[next] ?? "");
              return;
            }
            if (
              e.key === "ArrowDown" &&
              !e.shiftKey &&
              historyIndex !== null &&
              el.selectionStart === el.value.length
            ) {
              e.preventDefault();
              const next = historyIndex - 1;
              setHistoryIndex(next < 0 ? null : next);
              setQuestion(next < 0 ? draftRef.current : (history[next] ?? ""));
              return;
            }
            if (e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            submit(e.metaKey || e.ctrlKey);
          }}
        />
        <button
          type="button"
          aria-label={busy ? "Stop" : "Ask"}
          disabled={disabled || (!busy && !question.trim())}
          onClick={() => (busy ? onStop() : submit(false))}
          className={cn(
            "flex size-9 shrink-0 items-center justify-center rounded-full transition-opacity disabled:opacity-40",
            !disabled && "cursor-pointer",
          )}
          style={{ background: "var(--foreground)", color: "var(--background)" }}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ArrowUp className="size-4" />}
        </button>
      </div>
    </div>
  );
}
