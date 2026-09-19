"use client";

import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import type { BlockSpec } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { Button } from "@/components/ui/button";
import { UserMessage } from "./user-message";
import { AiMessage } from "./ai-message";
import { ResultCard } from "./result-card";
import { useScrollToLatest } from "./use-scroll-to-latest";
import type { Turn } from "./use-ai-conversation";

export interface ChatLogProps {
  turns: Turn[];
  onSave: (turn: Turn, view: BlockSpec["view"]) => void;
  rerun: (id: number, sql: string, planOverrides?: Partial<AiQueryPlan>) => Promise<void>;
  updateTurnPlan?: (id: number, plan: AiQueryPlan) => void;
  onStop: () => void;
}

export function ChatLog({ turns, onSave, rerun, updateTurnPlan, onStop }: ChatLogProps) {
  const [openId, setOpenId] = useState<number | null>(null);
  const prevLen = useRef(0);
  const scrollRef = useScrollToLatest<HTMLDivElement>(turns.at(-1)?.id);

  useEffect(() => {
    if (turns.length > prevLen.current) {
      const last = turns.at(-1);
      if (last) setOpenId(last.id);
    }
    prevLen.current = turns.length;
  }, [turns.length, turns]);

  if (turns.length === 0) return null;

  const runTurn = async (turn: Turn, sql: string, planOverrides?: Partial<AiQueryPlan>) => {
    setOpenId(turn.id);
    await rerun(turn.id, sql, planOverrides);
  };

  return (
    <div ref={scrollRef} className="flex-1 min-h-0 overflow-y-auto scrollbar-thin flex flex-col">
      <div className="mt-auto flex flex-col gap-3 px-4 py-3">
        {turns.map((turn) => {
          const resultOpen = openId === turn.id;
          return (
            <div key={turn.id} className="flex flex-col gap-1.5">
              <UserMessage turn={turn} />
              <AiMessage
                turn={turn}
                onRun={(sql, planOverrides) => runTurn(turn, sql, planOverrides)}
                onUpdatePlan={(plan) => updateTurnPlan?.(turn.id, plan)}
                onStop={onStop}
              />
              {resultOpen && turn.queryRunning && (
                <div
                  className="flex items-center gap-2 py-2 pl-1 text-[13px]"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  <Loader2 className="size-4 animate-spin" />
                  Running query…
                  <Button variant="ghost" size="sm" onClick={onStop}>
                    Stop
                  </Button>
                </div>
              )}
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
