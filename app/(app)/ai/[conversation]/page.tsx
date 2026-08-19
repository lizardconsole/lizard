"use client";

import { useState } from "react";
import type { BlockSpec } from "@/lib/types";
import { PreviewPane } from "../preview-pane";
import { SaveDashboardDialog } from "../../save-dashboard-dialog";
import { useAiConversationContext } from "../ai-conversation-provider";
import type { Turn } from "../use-ai-conversation";

export default function Page() {
  const { activeTurn, rerun, stop } = useAiConversationContext();
  const [savingTurn, setSavingTurn] = useState<{ turn: Turn; view: BlockSpec["view"] } | null>(null);

  const savingSpec: BlockSpec | null =
    savingTurn?.turn.plan && savingTurn.turn.result
      ? {
          title: savingTurn.turn.question,
          query: {
            target: savingTurn.turn.plan.target,
            connections: savingTurn.turn.plan.connections,
            sql: savingTurn.turn.plan.sql,
            dialect: savingTurn.turn.plan.dialect,
          },
          view: savingTurn.view,
          linkTo: null,
          cacheSeconds: null,
        }
      : null;

  return (
    <>
      <PreviewPane
        key={activeTurn?.id ?? "empty"}
        turn={activeTurn}
        onSave={(turn, view) => setSavingTurn({ turn, view })}
        onRun={(sql) => (activeTurn ? rerun(activeTurn.id, sql) : Promise.resolve())}
        onStop={stop}
      />
      <SaveDashboardDialog
        open={!!savingTurn}
        onOpenChange={(open) => !open && setSavingTurn(null)}
        defaultName={savingTurn?.turn.question.slice(0, 60) ?? ""}
        spec={savingSpec}
      />
    </>
  );
}
