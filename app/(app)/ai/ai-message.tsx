"use client";

import { Sparkles } from "lucide-react";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { EditQueryDialog } from "./edit-query-dialog";
import type { Turn } from "./use-ai-conversation";

export interface AiMessageProps {
  turn: Turn;
  onRun: (sql: string, planOverrides?: Partial<AiQueryPlan>) => Promise<void>;
  onUpdatePlan?: (updatedPlan: AiQueryPlan) => void;
  onStop: () => void;
}

interface PlanSummaryProps {
  plan: AiQueryPlan;
}

function PlanSummary({ plan }: PlanSummaryProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <p style={{ color: "var(--muted-foreground)" }}>{plan.explanation}</p>
      {((plan.tablesUsed && plan.tablesUsed.length > 0) || (plan.filtersApplied && plan.filtersApplied.length > 0)) && (
        <div className="flex flex-wrap items-center gap-1 pt-0.5">
          {plan.tablesUsed?.map((table) => (
            <span
              key={table}
              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-medium bg-muted/60 text-muted-foreground border border-border/50"
            >
              {table}
            </span>
          ))}
          {plan.filtersApplied?.map((filter, i) => (
            <span
              key={i}
              className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] bg-primary/10 text-primary dark:text-primary/90 border border-primary/20"
            >
              {filter}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

export function AiMessage({ turn, onRun, onUpdatePlan, onStop }: AiMessageProps) {
  if (!turn.plan && !turn.error) return null;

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
        {turn.plan && <PlanSummary plan={turn.plan} />}
        {turn.error && (
          <p className="mt-1" style={{ color: "var(--destructive)" }}>
            {turn.error.includes("Forbidden") || turn.error.includes("Only SELECT") ? "Blocked by SQL Guard: " : ""}
            {turn.error}
          </p>
        )}
        {turn.plan && (
          <EditQueryDialog turn={turn} plan={turn.plan} onRun={onRun} onUpdatePlan={onUpdatePlan} onStop={onStop} />
        )}
      </div>
    </div>
  );
}
