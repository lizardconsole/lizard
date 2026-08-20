"use client";

import { useMemo, useState } from "react";
import { Star, Download } from "lucide-react";
import type { AiQueryPlan, BlockSpec, QueryResult } from "@/lib/types";
import { blockViewKey } from "@/lib/types/dashboard";
import { suggestCharts, type Suggestion } from "@/lib/charts/suggest";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { VisualizeButton } from "@/components/charts/visualize-button";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/components/auth-context";
import { feature } from "@/components/feature-flags";
import { Card, CardContent } from "@/components/ui/card";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";

// Must match BlockRenderer's own hardcoded table maxRows={50} — there's no
// prop path to read it back out, so this is the one place it has to be
// kept in sync by hand.
const TABLE_DISPLAY_ROWS = 50;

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
export function ResultCard({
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
      view: {
        kind: "chart",
        chartType,
        xField: plan.xField,
        yFields,
        seriesField: plan.seriesField ?? null,
        thresholds: null,
      },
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
  const active = suggestions.find((s) => blockViewKey(s.view) === picked) ?? planSuggestion ?? hinted ?? suggestions[0];

  return (
    <div className="mb-2">
      <Card size="sm">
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
            {feature("export") && (
              <Button variant="ghost" size="sm" onClick={() => setExporting(true)}>
                <Download className="size-3.5" /> Export
              </Button>
            )}
            {isEditor && (
              <Button variant="secondary" size="sm" onClick={() => onSave(active.view)}>
                <Star className="size-3.5" /> Save query
              </Button>
            )}
          </div>
          <BlockRenderer spec={blockSpecFrom(question, plan, active)} result={result} height={340} hideTableFooter />
        </CardContent>
        {exporting && (
          <ExportDialog
            source={{ kind: "result", result, filename: "ai-result.csv" }}
            onClose={() => setExporting(false)}
          />
        )}
      </Card>
      {/* One status line for every view kind, always in the same place —
          hideTableFooter above suppresses ResultGrid's own built-in one so
          table doesn't show two. Rendered outside the Card, not inside it:
          Card has overflow-hidden, and this was getting clipped by it when
          it lived alongside BlockRenderer in CardContent. TABLE_DISPLAY_ROWS
          mirrors BlockRenderer's own hardcoded table maxRows={50}. */}
      <div className="flex gap-3 mt-1.5 px-1 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
        <span>
          {result.rowCount.toLocaleString()} rows{result.truncated && " (truncated at cap)"}
        </span>
        <span>{result.durationMs} ms</span>
        {active.view.kind === "table" && result.rowCount > TABLE_DISPLAY_ROWS && (
          <span>showing first {TABLE_DISPLAY_ROWS}</span>
        )}
      </div>
    </div>
  );
}
