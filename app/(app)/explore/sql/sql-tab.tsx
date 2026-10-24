"use client";

import { usePermission } from "@/hooks/permission";
import { useEffect, useMemo, useState } from "react";
import { Star, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { QueryComposer, useQueryTarget } from "@/components/query-editor";
import { ResultGrid } from "@/components/charts/result-grid";
import { SaveDashboardDialog } from "../../save-dashboard-dialog";
import { suggestCharts } from "@/lib/charts/suggest";
import { useResultRowClick } from "@/components/browse/use-result-row-click";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY, genKey } from "@/lib/gen-key";
import { config } from "@/config/client";
import { useConsumeRestore, useExplore, type SqlHistoryEntry } from "../explore-context";
import type { BlockSpec, QueryLanguage, QuerySpec, QueryResult } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { blockViewKey } from "@/lib/types/dashboard";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";

const QUERY_LANGUAGE_PREF_KEY = "explore.query-language";

export function SqlTab() {
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const { canEdit } = usePermission();

  const [selectedNames, setSelectedNames, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [language, setLanguage] = usePref<QueryLanguage>(QUERY_LANGUAGE_PREF_KEY, "mongo");
  const [sql, setSql] = useState("");
  const [script, setScript] = useState("");

  useConsumeRestore(pendingRestoreSql, consumeRestoreSql, (entry: SqlHistoryEntry) => {
    setSelectedNames(entry.connections);
    if (entry.mode === "mongo") {
      setScript(entry.text);
      setLanguage("mongo");
    } else {
      setSql(entry.text);
      setLanguage("sql");
    }
  });

  const { target, dialect } = useQueryTarget(selectedNames, language);
  const native = dialect === "mongo";
  const text = native ? script : sql;
  const setText = native ? setScript : setSql;
  const query: QuerySpec = { target, connections: selectedNames, sql: text, dialect };

  const canRun = selectedNames.length > 0 && !!text.trim();

  const [result, setResult] = useState<QueryResult | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [pickedViewKey, setPickedViewKey] = useState<string | null>(null);

  useEffect(() => {
    setPickedViewKey(null);
  }, [result]);

  const suggestions = useMemo(() => (result ? suggestCharts(result) : []), [result]);

  const singleConnection = target === "single" && selectedNames.length === 1 ? selectedNames[0] : undefined;
  const onResultRowClick = useResultRowClick(singleConnection, result);

  const active = useMemo(() => {
    if (!result) return null;
    const tableSuggestion = suggestions.find((s) => s.view.kind === "table") ?? suggestions.at(-1);
    if (pickedViewKey === null) return tableSuggestion;
    return suggestions.find((s) => blockViewKey(s.view) === pickedViewKey) ?? tableSuggestion;
  }, [result, suggestions, pickedViewKey]);

  const savingSpec: BlockSpec | null = result && canRun && active ? { title: "", query, view: active.view } : null;

  function remember(run: QuerySpec) {
    recordHistory({
      type: "sql",
      text: run.sql,
      mode: run.dialect === "mongo" ? "mongo" : run.target,
      connections: run.connections,
    });
  }

  function onResult(next: QueryResult, run: QuerySpec) {
    remember(run);
    setError(null);
    setResult(next);
  }

  function onError(message: string, run: QuerySpec) {
    remember(run);
    setError(message);
    setResult(null);
  }

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <QueryComposer
            connections={selectedNames}
            onConnectionsChange={setSelectedNames}
            autoSelectFirst={!scopeLoading}
            language={language}
            onLanguageChange={setLanguage}
            aiSettingsKey={genKey("ai", "explore-sql-settings", selectedNames)}
            value={text}
            onChange={setText}
            onResult={onResult}
            onError={onError}
            minRows={3}
            autoFocus
            actions={
              canEdit && (
                <Button size="sm" variant="secondary" onClick={() => setSaveOpen(true)} disabled={!canRun}>
                  <Star className="size-3.5" />
                  Save
                </Button>
              )
            }
          />
        </CardContent>
      </Card>
      {error && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      {result && active && (
        <Card className="mt-3">
          <CardContent className="p-4 space-y-3">
            <div className="flex items-center gap-2 mb-2 -mt-6">
              <ViewSelector
                suggestions={suggestions}
                activeViewKey={blockViewKey(active.view)}
                onViewKeyChange={setPickedViewKey}
                size="md"
              />
              <span className="flex-1" />
              {config.features.export && (
                <Button size="sm" variant="ghost" onClick={() => setExporting(true)}>
                  <Download className="size-3.5" /> Export
                </Button>
              )}
            </div>
            <div className="h-[65vh] min-h-[340px] flex flex-col">
              {active.view.kind === "table" ? (
                <ResultGrid result={result} maxHeight="65vh" {...(onResultRowClick && { onRowClick: onResultRowClick })} />
              ) : (
                <BlockRenderer spec={{ title: "", query, view: active.view }} result={result} height="100%" />
              )}
            </div>
          </CardContent>
        </Card>
      )}
      <SaveDashboardDialog open={saveOpen} onOpenChange={setSaveOpen} spec={savingSpec} />
      {exporting && result && (
        <ExportDialog source={{ kind: "result", result, filename: "query-result.csv" }} onClose={() => setExporting(false)} />
      )}
    </div>
  );
}
