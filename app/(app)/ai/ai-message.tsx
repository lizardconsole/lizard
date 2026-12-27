"use client";

import { useState } from "react";
import { Sparkles } from "lucide-react";
import type { QueryRequest } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { FixQueryButton } from "@/components/ai/fix-query-button";
import { EditQueryDialog } from "./edit-query-dialog";
import { STOPPED, type Turn } from "./hooks";

export interface AiMessageProps {
  turn: Turn;
  onRun(sql: string, planOverrides?: Partial<AiQueryPlan>): Promise<void>;
  onUpdatePlan?(updatedPlan: AiQueryPlan): void;
  onStop(): void;
}

interface PlanSummaryProps {
  plan: AiQueryPlan;
}

function PlanSummary({ plan }: PlanSummaryProps) {
  return (
    <div className="flex flex-col gap-1.5">
      <p className="text-muted-foreground">{plan.explanation}</p>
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

interface FixFailedQueryProps {
  question: string;
  plan: AiQueryPlan;
  error: string;
  onRun: AiMessageProps["onRun"];
}

function FixFailedQuery({ question, plan, error, onRun }: FixFailedQueryProps) {
  const [fixError, setFixError] = useState<string | null>(null);
  const { target, connections, sql, dialect } = plan;

  function onFixed(fixed: QueryRequest) {
    setFixError(null);
    void onRun(fixed.sql, { target: fixed.target, connections: fixed.connections, dialect: fixed.dialect });
  }

  return (
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <FixQueryButton
        title={question}
        query={{ target, connections, sql, dialect }}
        error={error}
        settings={undefined}
        onFixed={onFixed}
        onError={setFixError}
      />
      {fixError && <p className="w-full text-destructive">{fixError}</p>}
    </div>
  );
}

export function AiMessage({ turn, onRun, onUpdatePlan, onStop }: AiMessageProps) {
  if (!turn.plan && !turn.error) return null;
  const failure = !turn.running && turn.error !== STOPPED ? turn.error : undefined;

  return (
    <div className="flex items-start gap-2">
      <div className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-soft">
        <Sparkles className="size-3 text-primary" />
      </div>
      <div className="max-w-[85%] rounded-4xl border bg-card px-3 py-2 text-[12.5px] rounded-tl border-border">
        {turn.plan && <PlanSummary plan={turn.plan} />}
        {turn.error && (
          <p className="mt-1 text-destructive">
            {turn.error.includes("Forbidden") || turn.error.includes("Only SELECT") ? "Blocked by SQL Guard: " : ""}
            {turn.error}
          </p>
        )}
        {turn.plan && failure && <FixFailedQuery question={turn.question} plan={turn.plan} error={failure} onRun={onRun} />}
        {turn.plan && <EditQueryDialog turn={turn} plan={turn.plan} onRun={onRun} onUpdatePlan={onUpdatePlan} onStop={onStop} />}
      </div>
    </div>
  );
}
