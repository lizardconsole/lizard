"use client";
// Renders one Ask-AI turn: the trace timeline, the generated SQL, a loading
// state while it executes, and the result/chart once it lands. Pure
// presentation — AiTab owns the turn's data and how it gets there (the SSE
// stream, rerun, save).
import { useMemo, useState } from "react";
import { ChevronRight, Loader2, Star } from "lucide-react";
import type { AiQueryPlan, ChartSpec, ChartType, QueryResult } from "@/lib/types";
import { CHART_TYPES } from "@/lib/types/dashboard";
import { suggestCharts, type Suggestion } from "@/lib/charts/suggest";
import { ChartRenderer } from "@/components/charts/chart-renderer";
import { VisualizeButton } from "@/components/charts/visualize-button";
import { SqlPreview } from "@/app/explore/ai/sql-preview";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";

export interface TraceStep {
  label: string;
}

export interface Turn {
  question: string;
  plan?: AiQueryPlan;
  result?: QueryResult;
  error?: string;
  running?: boolean;
  // One chronological timeline of everything that's happened this turn —
  // phase transitions and tool calls both land here in order, so the UI has
  // a single "last line" to show collapsed and a single list to expand.
  trace?: TraceStep[];
}

// Builds the chart spec ChartRenderer needs from one suggestCharts() entry —
// same heuristic the manual Visualize button uses, so a monthly trend picks
// a line chart automatically with no extra AI call. Which suggestion to use
// is the caller's choice, so the result card can offer a type switcher
// instead of always taking suggestCharts()[0].
function chartSpecFrom(question: string, plan: AiQueryPlan, suggestion: Suggestion): ChartSpec {
  return {
    title: question,
    chartType: suggestion.chartType,
    target: plan.target,
    connections: plan.connections,
    sql: plan.sql,
    dialect: plan.dialect,
    xField: suggestion.xField,
    yFields: suggestion.yFields,
    seriesField: suggestion.seriesField,
    linkTo: null,
    thresholds: null,
    cacheSeconds: null,
  };
}

// Result card: renders the auto-picked chart plus a type switcher so a
// wrong guess (heuristic or AI hint alike) is a click to fix, not a trip
// through the full Visualize dialog. Defaults to the model's chartTypeHint
// when it matches one of suggestCharts()'s own suggestions, else its top
// pick; a manual click overrides both until the SQL itself changes. Mount
// with `key={plan.sql}` from the caller so editing+rerunning the query (a
// genuinely different result shape) gets a fresh instance — otherwise a
// manual pick from before the edit would keep winning forever, since
// "table" (always a valid suggestion) matches on every subsequent render.
function ResultChart({ question, plan, result }: { question: string; plan: AiQueryPlan; result: QueryResult }) {
  const suggestions = useMemo(() => suggestCharts(result), [result]);
  const hinted = plan.chartTypeHint ? suggestions.find((s) => s.chartType === plan.chartTypeHint) : undefined;
  const [chartType, setChartType] = useState<ChartType | null>(null);
  const active = suggestions.find((s) => s.chartType === chartType) ?? hinted ?? suggestions[0];

  return (
    <Card size="sm" className="mb-2">
      <CardContent>
        {suggestions.length > 1 && (
          <div className="flex items-center gap-1 mb-2">
            {suggestions.map((s) => (
              <button
                key={s.chartType}
                type="button"
                onClick={() => setChartType(s.chartType)}
                className={cn(
                  "px-2 py-0.5 rounded text-[12px] border transition-colors",
                  active.chartType === s.chartType
                    ? "bg-primary text-primary-foreground border-primary"
                    : "border-border text-muted-foreground hover:bg-muted",
                )}
              >
                {CHART_TYPES[s.chartType].label}
              </button>
            ))}
          </div>
        )}
        <ChartRenderer spec={chartSpecFrom(question, plan, active)} result={result} height={340} />
      </CardContent>
    </Card>
  );
}

export interface TurnViewProps {
  turn: Turn;
  onRerun: (sql: string) => Promise<void>;
  onSave: (t: Turn) => void;
  // Cancels whatever's currently running for this turn — the AI's own
  // exploration+execution, or a rerun of edited SQL — via the AbortController
  // AiTab wired into the underlying fetch.
  onStop: () => void;
}

// Mount with `key={turn.question}` from the caller so a new question gets a
// fresh instance — resets the trace-expanded toggle (and SqlPreview's own
// expand/edit state) without AiTab needing to manage any of that itself.
export function TurnView({ turn, onRerun, onSave, onStop }: TurnViewProps) {
  // Collapsed by default — the trace timeline shows only its last line
  // until expanded, like Claude Code's collapsible thinking trace.
  const [traceExpanded, setTraceExpanded] = useState(false);

  return (
    <div>
      <div className="text-[14px] font-medium mb-2">
        <span style={{ color: "var(--primary)" }}>›</span> {turn.question}
      </div>
      {turn.trace && turn.trace.length > 0 && (
        <div className="mb-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          <button
            type="button"
            className="flex items-center gap-1.5 opacity-80 hover:opacity-100"
            onClick={() => setTraceExpanded((v) => !v)}
          >
            <ChevronRight className={`size-3 shrink-0 transition-transform ${traceExpanded ? "rotate-90" : ""}`} />
            {turn.running && <Loader2 className="size-3.5 shrink-0 animate-spin" />}
            <span className="truncate">{turn.trace[turn.trace.length - 1].label}</span>
          </button>
          {traceExpanded && (
            <ul className="space-y-0.5 pl-4 mt-1" style={{ borderLeft: "2px solid var(--border)" }}>
              {turn.trace.map((step, j) => (
                <li key={j} className="opacity-80">
                  · {step.label}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
      {turn.plan && (
        <>
          <p className="text-[13px] mb-2" style={{ color: "var(--muted-foreground)" }}>
            {turn.plan.explanation}
          </p>
          <SqlPreview plan={turn.plan} running={turn.running} onRun={onRerun} onStop={onStop} />
        </>
      )}
      {turn.running && turn.plan && !turn.result && !turn.error && (
        <div
          className="flex items-center gap-2 py-6 justify-center text-[13px]"
          style={{ color: "var(--muted-foreground)" }}
        >
          <Loader2 className="size-4 animate-spin" />
          Running query…
          <Button variant="ghost" size="sm" onClick={onStop}>
            Stop
          </Button>
        </div>
      )}
      {turn.error && (
        <div
          className="rounded-md border px-4 py-3 text-[13px] mb-2"
          style={{
            color: "var(--destructive)",
            borderColor: "rgba(229,83,75,.4)",
            background: "rgba(229,83,75,.06)",
          }}
        >
          <strong>
            {turn.error.includes("Forbidden") || turn.error.includes("Only SELECT") ? "Blocked by SQL Guard: " : ""}
          </strong>
          {turn.error}
        </div>
      )}
      {turn.result && turn.plan && (
        <>
          <ResultChart key={turn.plan.sql} question={turn.question} plan={turn.plan} result={turn.result} />
          <div className="flex gap-2 mt-2">
            <Button variant="secondary" size="sm" onClick={() => onSave(turn)}>
              <Star className="size-3.5" /> Save query
            </Button>
            <VisualizeButton
              result={turn.result}
              source={{
                target: turn.plan.target,
                connections: turn.plan.connections,
                sql: turn.plan.sql,
                dialect: turn.plan.dialect,
              }}
            />
          </div>
        </>
      )}
    </div>
  );
}
