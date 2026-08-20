"use client";

import { useEffect, useRef, useState } from "react";
import type { BlockSpec } from "@/lib/types";
import { UserMessage } from "./user-message";
import { AiMessage } from "./ai-message";
import { ResultCard } from "./result-card";
import { useScrollToLatest } from "./use-scroll-to-latest";
import type { Turn } from "./use-ai-conversation";

export interface ChatLogProps {
  turns: Turn[];
  onSave: (turn: Turn, view: BlockSpec["view"]) => void;
  rerun: (id: number, sql: string) => Promise<void>;
  onStop: () => void;
}

export function ChatLog({ turns, onSave, rerun, onStop }: ChatLogProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const prevLen = useRef(0);
  const scrollRef = useScrollToLatest<HTMLDivElement>(turns[turns.length - 1]?.id);

  // A newly asked question points the accordion at itself right away, so its
  // result shows the moment it's ready — matches how the old single "active
  // preview" always showed the latest turn.
  useEffect(() => {
    if (turns.length > prevLen.current) {
      const last = turns[turns.length - 1];
      if (last) setOpenId(last.id);
    }
    prevLen.current = turns.length;
  }, [turns.length, turns]);

  if (turns.length === 0) return null;

  const runTurn = async (turn: Turn, sql: string) => {
    setOpenId(turn.id);
    await rerun(turn.id, sql);
  };

  return (
    <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto scrollbar-thin flex flex-col">
      {/* mt-auto, not justify-end on the scroll container: a short
          conversation sits flush against the composer below (closest to
          where you're reading/typing) instead of stranded at the top with
          dead space beneath it — like a real chat app. Once content
          actually exceeds the pane's height the margin collapses to 0 and
          this scrolls like a normal top-down log. */}
      <div className="mt-auto flex flex-col gap-3 px-4 py-3">
        {turns.map((turn) => {
          const resultOpen = openId === turn.id;
          return (
            <div key={turn.id} className="flex flex-col gap-1.5">
              <UserMessage turn={turn} />
              <AiMessage turn={turn} onRun={(sql) => runTurn(turn, sql)} onStop={onStop} />
              {resultOpen && turn.result && turn.plan && (
                <ResultCard
                  question={turn.question}
                  plan={turn.plan}
                  result={turn.result}
                  onSave={(view) => onSave(turn, view)}
                />
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
