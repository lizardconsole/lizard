"use client";

// The page's persistent result area: shows the active turn's trace,
// explanation, SQL, and chart/table — same order as the pre-redesign
// TurnView (question → reasoning → SQL → result): SQL sits right next to
// what it produced instead of scrolled away near the composer, so verifying
// "what query made this chart" doesn't need a trip down the page.
import { useMemo, useState } from "react";
import { ChevronRight, Loader2, Star, Download } from "lucide-react";
import type { AiQueryPlan, BlockSpec, QueryResult } from "@/lib/types";
import { blockViewKey } from "@/lib/types/dashboard";
import { suggestCharts, type Suggestion } from "@/lib/charts/suggest";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { VisualizeButton } from "@/components/charts/visualize-button";
import { AgentTrace } from "@/components/ai/agent-trace";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";
import { SqlPreview } from "./sql-preview";
import type { Turn } from "./use-ai-conversation";

function blockSpecFrom(question: string, plan: AiQueryPlan, suggestion: Suggestion): BlockSpec {
  return {
    title: question,
    query: { target: plan.target, connections: plan.connections, sql: plan.sql, dialect: plan.dialect },
    view: suggestion.view,
    linkTo: null,
    cacheSeconds: null,
  };
}

// See turn-view.tsx's original ResultChart doc comment (git history) for the
// full reasoning on suggestion/hint precedence — unchanged here.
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
  const source = { target: plan.target, connections: plan.connections, sql: plan.sql, dialect: plan.dialect };

  // The AI's own field mapping for chartTypeHints[0], when it gave one —
  // preferred over guessing x/y from the result shape. null for an older
  // history entry predating these fields, a table hint, or no hint at all.
  const planSuggestion = useMemo<Suggestion | null>(() => {
    const chartType = plan.chartTypeHints[0];
    const yFields = plan.yFields ?? [];
    if (!chartType || chartType === "table" || !plan.xField || yFields.length === 0) return null;
    return {
      view: { kind: "chart", chartType, xField: plan.xField, yFields, seriesField: plan.seriesField ?? null, thresholds: null },
      reason: "AI",
    };
  }, [plan.chartTypeHints, plan.xField, plan.yFields, plan.seriesField]);

  const suggestions = useMemo(() => {
    const all = suggestCharts(result);
    const heuristic = plan.chartTypeHints.length > 0 ? all : all.filter((s) => s.view.kind === "table");
    if (!planSuggestion) return heuristic;
    const key = blockViewKey(planSuggestion.view);
    return [planSuggestion, ...heuristic.filter((s) => blockViewKey(s.view) !== key)];
  }, [result, plan.chartTypeHints, planSuggestion]);

  const hinted = plan.chartTypeHints
    .map((hint) => suggestions.find((s) => blockViewKey(s.view) === hint))
    .find((s) => s !== undefined);
  const [picked, setPicked] = useState<string | null>(null);
  // Precedence: a manual pick > the AI's own mapping > a heuristic suggestion
  // matching its hint > the top heuristic guess.
  const active =
    suggestions.find((s) => blockViewKey(s.view) === picked) ?? planSuggestion ?? hinted ?? suggestions[0];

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
          <VisualizeButton result={result} source={source} />
          <Button variant="ghost" size="sm" onClick={() => setExporting(true)}>
            <Download className="size-3.5" /> Export
          </Button>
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

export interface PreviewPaneProps {
  turn: Turn | undefined;
  onSave: (turn: Turn, view: BlockSpec["view"]) => void;
  onRun: (sql: string) => Promise<void>;
  onStop: () => void;
}

// Only ever rendered from app/(app)/ai/[conversation]/page.tsx, where a turn
// should always exist shortly after mount — !turn is just the brief window
// before hydration populates it, not a real empty state (that's the bare
// /ai route's own page instead).
//
// Mount with `key={turn.id}` from the caller so switching the active turn
// (a new question, or picking one from the log) resets the trace-expanded
// toggle without this component needing to manage that itself.
export function PreviewPane({ turn, onSave, onRun, onStop }: PreviewPaneProps) {
  if (!turn) return null;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin flex flex-col">
      {/* mt-auto, not justify-end on the scroll container: a short answer sits
          flush against the log/composer below (closest to where you just
          typed) instead of stranded at the top with dead space beneath it.
          Once content actually exceeds the pane's height the margin collapses
          to 0 and this scrolls like a normal top-down block. */}
      <div className="mt-auto px-4 py-3">
        <div className="flex items-center gap-1 text-[14px] font-medium mb-2">
          <ChevronRight className="size-3.5 shrink-0" style={{ color: "var(--primary)" }} />
          {turn.question}
        </div>
        <AgentTrace steps={turn.trace} running={turn.running} className="mb-2" />
        {turn.plan && (
          <>
            <p className="text-[13px] mb-2" style={{ color: "var(--muted-foreground)" }}>
              {turn.plan.explanation}
            </p>
            <SqlPreview plan={turn.plan} running={turn.running} onRun={onRun} onStop={onStop} />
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
          <ResultChart
            key={turn.plan.sql}
            question={turn.question}
            plan={turn.plan}
            result={turn.result}
            onSave={(view) => onSave(turn, view)}
          />
        )}
      </div>
    </div>
  );
}
