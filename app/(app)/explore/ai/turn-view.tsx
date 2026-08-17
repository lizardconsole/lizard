"use client";
// Renders one Ask-AI turn: the trace timeline, the generated SQL, a loading
// state while it executes, and the result/chart once it lands. Pure
// presentation — AiTab owns the turn's data and how it gets there (the SSE
// stream, rerun, save).
import { useMemo, useState } from "react";
import { Loader2, Star, Download } from "lucide-react";
import type { AiQueryPlan, BlockSpec, QueryResult } from "@/lib/types";
import { blockViewKey } from "@/lib/types/dashboard";
import { suggestCharts, type Suggestion } from "@/lib/charts/suggest";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { VisualizeButton } from "@/components/charts/visualize-button";
import { SqlPreview } from "@/app/(app)/explore/ai/sql-preview";
import { AgentTrace, type TraceStep } from "@/components/ai/agent-trace";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";

export type { TraceStep };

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
function blockSpecFrom(question: string, plan: AiQueryPlan, suggestion: Suggestion): BlockSpec {
  return {
    title: question,
    query: {
      target: plan.target,
      connections: plan.connections,
      sql: plan.sql,
      dialect: plan.dialect,
    },
    view: suggestion.view,
    linkTo: null,
    cacheSeconds: null,
  };
}

// Result card: renders the auto-picked chart plus a type switcher so a
// wrong guess (heuristic or AI hint alike) is a click to fix, not a trip
// through the full Visualize dialog. Defaults to the model's highest-
// confidence chartTypeHints entry that matches one of suggestCharts()'s own
// suggestions, else its top pick; a manual click overrides both until the
// SQL itself changes. Mount with `key={plan.sql}` from the caller so
// editing+rerunning the query (a genuinely different result shape) gets a
// fresh instance — otherwise a manual pick from before the edit would keep
// winning forever, since "table" (always a valid suggestion) matches on
// every subsequent render.
function ResultChart({
  question,
  plan,
  result,
  onSave,
}: {
  question: string;
  plan: AiQueryPlan;
  result: QueryResult;
  onSave: (view: BlockSpec["view"]) => void;
}) {
  const { isEditor } = useAuth();
  const [exporting, setExporting] = useState(false);
  const suggestions = useMemo(() => {
    const all = suggestCharts(result);
    if (plan.chartTypeHints.length > 0) {
      // Only suggest the hinted chart types and the fallback table view
      const hints: string[] = plan.chartTypeHints;
      return all.filter((s) => hints.includes(blockViewKey(s.view)) || s.view.kind === "table");
    }
    // No chart type hints returned from LLM: only allow table view
    return all.filter((s) => s.view.kind === "table");
  }, [result, plan.chartTypeHints]);

  // Suggestions are identified by their view key ("bar", "table", …) rather
  // than by a chart type, since a table is now a view kind and not a chart.
  // chartTypeHints is ordered by confidence, so the first hint with a
  // matching suggestion wins.
  const hinted = plan.chartTypeHints
    .map((hint) => suggestions.find((s) => blockViewKey(s.view) === hint))
    .find((s) => s !== undefined);
  const [picked, setPicked] = useState<string | null>(null);
  const active = suggestions.find((s) => blockViewKey(s.view) === picked) ?? hinted ?? suggestions[0];

  return (
    <Card size="sm" className="mb-2">
      <CardContent>
        <div className="flex items-center gap-2 mb-2">
          <ViewSelector
            suggestions={suggestions}
            activeViewKey={blockViewKey(active.view)}
            onViewKeyChange={(key) => setPicked(key)}
            size="md"
          />
          <span className="flex-1" />
          <Button variant="ghost" size="sm" onClick={() => setExporting(true)}>
            <Download className="size-3.5" /> Export
          </Button>
          {/* Saves the answer as a dashboard — an editor+ write. */}
          {isEditor && (
            <Button variant="secondary" size="sm" onClick={() => onSave(active.view)}>
              <Star className="size-3.5" /> Save query
            </Button>
          )}
        </div>
        <BlockRenderer spec={blockSpecFrom(question, plan, active)} result={result} height={340} />
      </CardContent>
      {exporting && (
        <ExportDialog
          source={{ kind: "result", result, filename: "ai-result.csv" }}
          onClose={() => setExporting(false)}
        />
      )}
    </Card>
  );
}

export interface TurnViewProps {
  turn: Turn;
  onRerun: (sql: string) => Promise<void>;
  onSave: (t: Turn, view: BlockSpec["view"]) => void;
  // Cancels whatever's currently running for this turn — the AI's own
  // exploration+execution, or a rerun of edited SQL — via the AbortController
  // AiTab wired into the underlying fetch.
  onStop: () => void;
}

// Mount with `key={turn.question}` from the caller so a new question gets a
// fresh instance — resets the trace-expanded toggle (and SqlPreview's own
// expand/edit state) without AiTab needing to manage any of that itself.
export function TurnView({ turn, onRerun, onSave, onStop }: TurnViewProps) {
  return (
    <div>
      <div className="text-[14px] font-medium mb-2">
        <span style={{ color: "var(--primary)" }}>›</span> {turn.question}
      </div>
      <AgentTrace steps={turn.trace} running={turn.running} className="mb-2" />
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
          <ResultChart
            key={turn.plan.sql}
            question={turn.question}
            plan={turn.plan}
            result={turn.result}
            onSave={(view) => onSave(turn, view)}
          />
          <div className="flex gap-2 mt-2">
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
