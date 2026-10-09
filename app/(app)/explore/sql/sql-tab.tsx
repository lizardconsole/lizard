"use client";

import { usePermission } from "@/hooks/permission";
import { useEffect, useMemo, useState } from "react";
import { Play, Star, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { useAction } from "@/hooks/action";
import { useKey } from "@/hooks/key";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import { Card, CardContent } from "@/components/ui/card";
import { SqlEditor } from "@/components/ui/sql-editor";
import { ResultGrid } from "@/components/charts/result-grid";
import { SaveDashboardDialog } from "../../save-dashboard-dialog";
import { suggestCharts } from "@/lib/charts/suggest";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName } from "@/components/connections/use-connections";
import { useSqlCompletionSchema } from "@/components/browse/use-sql-completion";
import { useResultRowClick } from "@/components/browse/use-result-row-click";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY, genKey } from "@/lib/gen-key";
import { config } from "@/config/client";
import { useConsumeRestore, useExplore, type SqlHistoryEntry } from "../explore-context";
import type { BlockSpec, DbEngine, QuerySpec, QueryResult, QueryTarget, SqlDialect } from "@/lib/types";
import type { AiSettingsValue } from "@/components/ai/ai-settings";
import { FixAiSettings, FixQueryButton } from "@/components/ai/fix-query-button";
import { requiresFederation } from "@/lib/types";
import { dialectForEngines, resolveQueryTarget } from "@/lib/query-target";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { blockViewKey } from "@/lib/types/dashboard";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";

interface RunOverrides {
  sql: string;
  selectedNames: string[];
  target?: QueryTarget;
  dialect?: SqlDialect;
}

export function SqlTab() {
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const { canEdit } = usePermission();

  const [selectedNames, setSelectedNames, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [sql, setSql] = useState("");

  const connectionsByName = useConnectionsByName(selectedNames);
  const enginesOf = (names: string[]): DbEngine[] => names.map((n) => connectionsByName.get(n)?.engine).filter((e): e is DbEngine => !!e);

  useConsumeRestore(pendingRestoreSql, consumeRestoreSql, (entry: SqlHistoryEntry) => {
    setSelectedNames(entry.connections);
    setSql(entry.text);
  });

  const canRun = selectedNames.length > 0;
  const federated = requiresFederation(enginesOf(selectedNames));
  const editorDialect: SqlDialect = federated ? "duckdb" : enginesOf(selectedNames)[0] === "mysql" ? "mysql" : "postgres";
  const completion = useSqlCompletionSchema(selectedNames);

  const [result, setResult] = useState<QueryResult | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [pickedViewKey, setPickedViewKey] = useState<string | null>(null);
  const [aiSettings, setAiSettings] = useState<AiSettingsValue>();

  useEffect(() => {
    setPickedViewKey(null);
  }, [result]);

  const suggestions = useMemo(() => (result ? suggestCharts(result) : []), [result]);

  const singleConnection = !federated && selectedNames.length === 1 ? selectedNames[0] : undefined;
  const onResultRowClick = useResultRowClick(singleConnection, result);

  const active = useMemo(() => {
    if (!result) return null;
    const tableSuggestion = suggestions.find((s) => s.view.kind === "table") ?? suggestions.at(-1);
    if (pickedViewKey === null) return tableSuggestion;
    return suggestions.find((s) => blockViewKey(s.view) === pickedViewKey) ?? tableSuggestion;
  }, [result, suggestions, pickedViewKey]);

  const savingSpec: BlockSpec | null =
    result && selectedNames.length > 0 && active
      ? {
          title: "",
          query: {
            target: federated ? "federated" : "single",
            connections: selectedNames,
            sql,
            dialect: dialectForEngines(federated ? "federated" : "single", enginesOf(selectedNames)),
          },
          view: active.view,
        }
      : null;

  const runAction = useAction(async (overrides: RunOverrides | undefined, signal) => {
    const runSql = overrides?.sql ?? sql;
    const runSelectedNames = overrides?.selectedNames ?? selectedNames;
    const runCanRun = runSelectedNames.length > 0;
    const runTarget = overrides?.target ?? (requiresFederation(enginesOf(runSelectedNames)) ? "federated" : "single");
    const runDialect = overrides?.dialect ?? dialectForEngines(runTarget, enginesOf(runSelectedNames));

    if (!runCanRun || !runSql.trim()) return;
    recordHistory({
      type: "sql",
      text: runSql,
      mode: runTarget,
      connections: runSelectedNames,
    });
    setError(null);
    try {
      const body = await request.post<QueryResult>(
        "/api/query",
        {
          target: runTarget,
          connections: runSelectedNames,
          sql: runSql,
          dialect: runDialect,
        },
        { signal },
      );
      setResult(body);
    } catch (e) {
      setResult(null);
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
    }
  });

  useKey("Enter", () => runAction(undefined), { meta: true, capture: true });

  function onFixed(fixed: QuerySpec) {
    setSql(fixed.sql);
    setSelectedNames(fixed.connections);
    runAction({ sql: fixed.sql, selectedNames: fixed.connections, target: fixed.target, dialect: fixed.dialect });
  }

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-start gap-1">
            <div className="min-w-40 flex-1">
              <ConnectionScopePicker value={selectedNames} onChange={setSelectedNames} autoSelectFirst={!scopeLoading} />
            </div>
            {config.features.ai && (
              <FixAiSettings prefKey={genKey("ai", "explore-sql-settings", selectedNames.toSorted().join(","))} onChange={setAiSettings} />
            )}
          </div>
          {selectedNames.length > 1 && (
            <p className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Each connection is attached under its own name — address tables as <code className="code">connection.schema.table</code>.
            </p>
          )}
          <SqlEditor
            value={sql}
            onChange={setSql}
            placeholder={
              selectedNames.length > 1 ? "select * from conn1.public.users u join conn2.public.orders o on …" : "select * from …"
            }
            minRows={3}
            dialect={editorDialect}
            autoFocus
            {...completion}
          />
          <div className="flex flex-wrap items-center justify-end gap-2">
            <AsyncButton
              size="sm"
              onClick={() => runAction(undefined)}
              onCancel={runAction.abort}
              cancelLabel="Cancel"
              pending={runAction.pending}
              disabled={!canRun || !sql.trim()}
              title="Run query (⌘Enter)"
            >
              <Play className="size-3.5" />
              Run
              <span className="text-[10px] ml-1 opacity-60">⌘↵</span>
            </AsyncButton>
            {canEdit && (
              <Button size="sm" variant="secondary" onClick={() => setSaveOpen(true)} disabled={!canRun || !sql.trim()}>
                <Star className="size-3.5" />
                Save
              </Button>
            )}
            {error && config.features.ai && (
              <FixQueryButton
                title=""
                query={{
                  target: federated ? "federated" : "single",
                  connections: selectedNames,
                  sql,
                  dialect: dialectForEngines(federated ? "federated" : "single", enginesOf(selectedNames)),
                }}
                error={error}
                settings={aiSettings}
                onFixed={onFixed}
                onError={setError}
              />
            )}
          </div>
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
                <BlockRenderer
                  spec={{
                    title: "",
                    query: {
                      target: federated ? "federated" : "single",
                      connections: selectedNames,
                      sql,
                      dialect: resolveQueryTarget(selectedNames, connectionsByName).dialect,
                    },
                    view: active.view,
                  }}
                  result={result}
                  height="100%"
                />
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
