"use client";

// The fixed bottom composer. Enter asks as a follow-up (keeping whatever
// conversation memory is live); Ctrl/Cmd+Enter starts a fresh conversation
// first — the keyboard equivalent of the header's "New conversation" button,
// for staying in the box instead of reaching for the mouse. Shift+Enter is
// left alone so a multi-line question is still possible.
import { useState } from "react";
import { Loader2 } from "lucide-react";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupTextarea } from "@/components/ui/input-group";
import { Switch } from "@/components/ui/switch";

export interface ComposerProps {
  disabled: boolean;
  busy: boolean;
  onAsk: (question: string) => void;
  onStop: () => void;
  onNewConversation: () => void;
  showAutoDetectRelations: boolean;
  autoDetectRelations: boolean;
  onAutoDetectRelationsChange: (checked: boolean) => void;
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
}: ComposerProps) {
  const [question, setQuestion] = useState("");

  const submit = (fresh: boolean) => {
    const q = question.trim();
    if (!q || disabled) return;
    setQuestion("");
    if (fresh) onNewConversation();
    onAsk(q);
  };

  return (
    <div className="shrink-0 px-3 pb-3 pt-1.5">
      {/* Floats above the log/pane instead of sitting flush against the page
          edge — the shadow is what reads as "this is the one place you type",
          same InputGroup family the old single-line composer used.
          has-disabled:* overrides: InputGroup's own styling fades the whole
          box when ANY descendant is disabled — meant for a genuinely
          disabled field, but the Ask button is also disabled whenever the
          textarea is simply empty, which is most of the time. Only the
          button itself should look muted then, not the box you're typing
          into. */}
      <InputGroup className="shadow-md has-disabled:bg-card has-disabled:opacity-100 dark:has-disabled:bg-input/30">
        {showAutoDetectRelations && (
          <InputGroupAddon align="block-start" className="border-b" style={{ borderColor: "var(--border)" }}>
            <label className="flex items-center gap-1.5 cursor-pointer text-[12.5px]">
              <Switch size="sm" checked={autoDetectRelations} onCheckedChange={onAutoDetectRelationsChange} />
              Guess relations without a declared FK
            </label>
          </InputGroupAddon>
        )}
        <InputGroupTextarea
          autoFocus
          rows={1}
          className="max-h-40"
          placeholder={disabled ? "Pick a connection to ask about…" : "Ask a follow-up… (Enter to send, Ctrl+Enter for a new conversation)"}
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.shiftKey) return;
            e.preventDefault();
            submit(e.metaKey || e.ctrlKey);
          }}
        />
        <InputGroupAddon align="block-end">
          <span className="flex-1" />
          <InputGroupButton
            size="sm"
            variant={busy ? "secondary" : "default"}
            disabled={disabled || (!busy && !question.trim())}
            onClick={() => (busy ? onStop() : submit(false))}
          >
            {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
            {busy ? "Stop" : "Ask"}
          </InputGroupButton>
        </InputGroupAddon>
      </InputGroup>
    </div>
  );
}
