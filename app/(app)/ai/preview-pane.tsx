"use client";

// The page's persistent result area: shows the active turn's trace,
// explanation, and chart/table (turn-view.tsx's old TurnView, minus the SQL
// block — that's now sql-preview.tsx, pinned above the composer instead).
import { useMemo, useState } from "react";
import { Loader2, Star, Download } from "lucide-react";
import type { AiQueryPlan, BlockSpec, QueryResult } from "@/lib/types";
import { blockViewKey } from "@/lib/types/dashboard";
import { suggestCharts, type Suggestion } from "@/lib/charts/suggest";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { VisualizeButton } from "@/components/charts/visualize-button";
import { AgentTrace } from "@/components/ai/agent-trace";
import { Button } from "@/components/ui/button";
import { Chip } from "@/components/ui/chip";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useAuth } from "@/components/auth-context";
import { Card, CardContent } from "@/components/ui/card";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";
import type { Turn } from "@/app/(app)/ai/use-ai-conversation";

// Spans the range of what the planner can do: single-table lookups,
// aggregation, trends, top-N, and cross-connection (federated) joins.
const EXAMPLE_QUESTIONS = [
  "how many customers per country?",
  "revenue by month this year",
  "top 10 customers by order count with their emails",
  "average order value last 30 days",
  "which products have never been ordered?",
  "monthly active users trend for the last 6 months",
  "orders that failed payment in the last week",
  "top 5 countries by total revenue",
  "customers who signed up but never placed an order",
  "daily order count for the last 14 days",
];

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
  const suggestions = useMemo(() => {
    const all = suggestCharts(result);
    if (plan.chartTypeHints.length > 0) return all;
    return all.filter((s) => s.view.kind === "table");
  }, [result, plan.chartTypeHints]);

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

function EmptyState({ onExample }: { onExample: (question: string) => void }) {
  return (
    <div className="flex-1 flex flex-col items-center justify-center gap-4 px-6">
      <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
        Try one of these:
      </p>
      <div className="flex flex-wrap gap-1.5 justify-center max-w-2xl">
        {EXAMPLE_QUESTIONS.map((example) => (
          <Tooltip key={example}>
            <TooltipTrigger
              render={
                <Chip className="hover:bg-muted" onClick={() => onExample(example)}>
                  {example}
                </Chip>
              }
            />
            <TooltipContent>{example}</TooltipContent>
          </Tooltip>
        ))}
      </div>
    </div>
  );
}

export interface PreviewPaneProps {
  turn: Turn | undefined;
  onExample: (question: string) => void;
  onSave: (turn: Turn, view: BlockSpec["view"]) => void;
  onStop: () => void;
}

// Mount with `key={turn.id}` from the caller so switching the active turn
// (a new question, or picking one from the log) resets the trace-expanded
// toggle without this component needing to manage that itself.
export function PreviewPane({ turn, onExample, onSave, onStop }: PreviewPaneProps) {
  if (!turn) return <EmptyState onExample={onExample} />;

  return (
    <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin flex flex-col">
      {/* mt-auto, not justify-end on the scroll container: a short answer sits
          flush against the log/composer below (closest to where you just
          typed) instead of stranded at the top with dead space beneath it.
          Once content actually exceeds the pane's height the margin collapses
          to 0 and this scrolls like a normal top-down block. */}
      <div className="mt-auto px-4 py-3">
        <div className="text-[14px] font-medium mb-2">
          <span style={{ color: "var(--primary)" }}>›</span> {turn.question}
        </div>
        <AgentTrace steps={turn.trace} running={turn.running} className="mb-2" />
        {turn.plan && (
          <p className="text-[13px] mb-2" style={{ color: "var(--muted-foreground)" }}>
            {turn.plan.explanation}
          </p>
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
    </div>
  );
}
