"use client";

import { useState } from "react";
import type { BlockSpec } from "@/lib/types";
import { ChatLog } from "../chat-log";
import { SaveDashboardDialog } from "../../save-dashboard-dialog";
import { useAiConversationContext } from "../ai-conversation-provider";
import type { Turn } from "../use-ai-conversation";

interface SavingTurn {
  turn: Turn;
  view: BlockSpec["view"];
}

function getBlock(turn: Turn | undefined, view: BlockSpec["view"] | undefined): BlockSpec | null {
  if (!turn || !view) return null;
  if (turn.plan && turn.result)
    return {
      title: turn.question,
      query: {
        target: turn.plan.target,
        connections: turn.plan.connections,
        sql: turn.plan.sql,
        dialect: turn.plan.dialect,
      },
      view: view,
    };
  return null;
}

export default function Page() {
  const { turns, rerun, updateTurnPlan, stop } = useAiConversationContext();
  const [savingTurn, setSavingTurn] = useState<SavingTurn | null>(null);

  return (
    <>
      <ChatLog
        turns={turns}
        onSave={(turn, view) => setSavingTurn({ turn, view })}
        rerun={rerun}
        updateTurnPlan={updateTurnPlan}
        onStop={stop}
      />
      <SaveDashboardDialog
        open={!!savingTurn}
        onOpenChange={(open) => !open && setSavingTurn(null)}
        defaultName={savingTurn?.turn.question.slice(0, 60) ?? ""}
        spec={getBlock(savingTurn?.turn, savingTurn?.view)}
      />
    </>
  );
}
