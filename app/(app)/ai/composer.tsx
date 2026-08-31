"use client";

// The fixed bottom composer — a centered floating pill (Direction A of the
// Ask AI redesign canvas), not a full-width box. Enter asks as a follow-up
// (keeping whatever conversation memory is live); Ctrl/Cmd+Enter starts a
// fresh conversation first — the keyboard equivalent of the header's "New
// conversation" button, for staying in the box instead of reaching for the
// mouse. Shift+Enter is left alone so a multi-line question is still
// possible.
import { useRef, useState } from "react";
import { ArrowUp, Loader2, Sparkles } from "lucide-react";
import { InputGroupTextarea } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";
import { AgentTrace, type TraceStep } from "@/components/ai/agent-trace";
import { cn } from "@/lib/utils";

export interface ComposerProps {
  disabled: boolean;
  busy: boolean;
  onAsk: (question: string) => void;
  onStop: () => void;
  onNewConversation: () => void;
  showAutoDetectRelations: boolean;
  autoDetectRelations: boolean;
  onAutoDetectRelationsChange: (checked: boolean) => void;
  // Most-recent-first, for up-arrow recall (shell-history style).
  history: string[];
  // The in-flight turn's trace, only while busy — a transient "thinking…"
  // status that lives here instead of getting baked into that turn's AI
  // message permanently. undefined/empty once done, so it disappears
  // rather than lingering as a stale record on a finished message.
  trace?: TraceStep[];
}

export function Composer({
  disabled,
  busy,
  onAsk,
  onStop,
  onNewConversation,
  showAutoDetectRelations,
  autoDetectRelations,
  onAutoDetectRelationsChange,
  history,
  trace,
}: ComposerProps) {
  const [question, setQuestion] = useState("");
  // null = editing a fresh draft, not cycling. draftRef holds that draft so
  // arrowing back down past the most recent history entry restores it.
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
      {busy && trace && trace.length > 0 && (
        <div className="w-full max-w-3xl px-1">
          <AgentTrace steps={trace} running={busy} />
        </div>
      )}
      {showAutoDetectRelations && (
        <div className="w-full max-w-3xl flex justify-end">
          <label
            className="flex items-center gap-1.5 cursor-pointer text-[11.5px]"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            <Switch size="sm" checked={autoDetectRelations} onCheckedChange={onAutoDetectRelationsChange} />
            Guess relations without a declared FK
          </label>
        </div>
      )}
      <div
        className="flex w-full max-w-3xl items-center gap-2 rounded-[50px] border bg-card py-1.5 pr-1.5 pl-4 shadow-lg"
        style={{ borderColor: "var(--border)" }}
      >
        <Sparkles className="size-4 shrink-0" style={{ color: "var(--primary)" }} />
        {/* min-h-0 overrides Textarea's own min-h-16 — field-sizing-content
            (already on Textarea) does the actual auto-grow, this just lets it
            start at one line instead of a fixed tall block. */}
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
            // Only take over up/down at the start/end of the text — a
            // multi-line draft still gets normal caret movement.
            if (e.key === "ArrowUp" && !e.shiftKey && el.selectionStart === 0 && el.selectionEnd === 0) {
              if (history.length === 0) return;
              e.preventDefault();
              if (historyIndex === null) draftRef.current = question;
              const next = historyIndex === null ? 0 : Math.min(historyIndex + 1, history.length - 1);
              setHistoryIndex(next);
              setQuestion(history[next]);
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
              setQuestion(next < 0 ? draftRef.current : history[next]);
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
