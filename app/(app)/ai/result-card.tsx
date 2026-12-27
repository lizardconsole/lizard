"use client";

import { useMemo, useState } from "react";
import { Star, Download } from "lucide-react";
import type { BlockSpec, QueryResult } from "@/lib/types";
import type { AiQueryPlan } from "@/lib/schemas/ai-plan";
import { blockViewKey } from "@/lib/types/dashboard";
import { suggestCharts, type Suggestion } from "@/lib/charts/suggest";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { Button } from "@/components/ui/button";
import { config } from "@/config/client";
import { Card, CardContent } from "@/components/ui/card";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";
import { SaveViewDialog } from "../views/save-view-dialog";

const TABLE_DISPLAY_ROWS = 50;

function blockSpecFrom(plan: AiQueryPlan, suggestion: Suggestion): BlockSpec {
  return {
    query: { target: plan.target, sql: plan.sql, dialect: plan.dialect },
    view: suggestion.view,
  };
}

export interface ResultCardProps {
  question: string;
  plan: AiQueryPlan;
  result: QueryResult;
}

export function ResultCard({ question, plan, result }: ResultCardProps) {
  const [exporting, setExporting] = useState(false);
  const [saving, setSaving] = useState(false);

  const planSuggestion = useMemo<Suggestion | null>(() => {
    const chartType = plan.chartTypeHints[0];
    const yFields = plan.yFields ?? [];
    if (!chartType || chartType === "table" || !plan.xField || yFields.length === 0) return null;
    const columns = new Set(result.columns.map((c) => c.name));
    if (![plan.xField, ...yFields].every((field) => columns.has(field))) return null;
    return {
      view: {
        kind: "chart",
        chartType,
        xField: plan.xField,
        yFields,
        seriesField: plan.seriesField,
      },
      reason: "AI",
    };
  }, [plan.chartTypeHints, plan.xField, plan.yFields, plan.seriesField, result.columns]);

  const suggestions = useMemo(() => {
    const all = suggestCharts(result);
    const heuristic = plan.chartTypeHints.length > 0 ? all : all.filter((s) => s.view.kind === "table");
    if (!planSuggestion) return heuristic;
    const key = blockViewKey(planSuggestion.view);
    return [planSuggestion, ...heuristic.filter((s) => blockViewKey(s.view) !== key)];
  }, [result, plan.chartTypeHints, planSuggestion]);

  const hinted = plan.chartTypeHints.map((hint) => suggestions.find((s) => blockViewKey(s.view) === hint)).find((s) => s !== undefined);
  const [picked, setPicked] = useState<string | null>(null);
  const active = suggestions.find((s) => blockViewKey(s.view) === picked) ?? planSuggestion ?? hinted ?? suggestions[0];

  if (!active) return null;
  const spec = blockSpecFrom(plan, active);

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
            {config.features.export && (
              <Button variant="ghost" size="sm" onClick={() => setExporting(true)}>
                <Download className="size-3.5" /> Export
              </Button>
            )}
            <Button variant="secondary" size="sm" onClick={() => setSaving(true)}>
              <Star className="size-3.5" /> Save
            </Button>
          </div>
          <BlockRenderer spec={spec} connections={plan.connections} result={result} height={340} hideTableFooter />
        </CardContent>
        {exporting && <ExportDialog source={{ kind: "result", result, filename: "ai-result.csv" }} onClose={() => setExporting(false)} />}
        {saving && (
          <SaveViewDialog spec={spec} connections={plan.connections} defaultName={question.slice(0, 60)} onClose={() => setSaving(false)} />
        )}
      </Card>
      <div className="flex gap-3 mt-1.5 px-1 text-[12px] text-muted-foreground-faint">
        <span>
          {result.rowCount.toLocaleString()} rows{result.truncated && " (truncated at cap)"}
        </span>
        <span>{result.duration} ms</span>
        {active.view.kind === "table" && result.rowCount > TABLE_DISPLAY_ROWS && <span>showing first {TABLE_DISPLAY_ROWS}</span>}
      </div>
    </div>
  );
}
