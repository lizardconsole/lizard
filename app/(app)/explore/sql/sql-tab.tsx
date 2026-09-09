"use client";

// /api/query runs raw SQL either against one relational connection in its
// own dialect ("single") or across several via an embedded DuckDB that
// ATTACHes each one read-only ("federated" — see lib/federation/duckdb.ts).
// Mongo has no native single-connection SQL dialect (registry.ts: dialect:
// null), so selecting a Mongo connection always runs through the federated
// DuckDB path under the hood, regardless of the mode toggle below.
import { useEffect, useMemo, useState } from "react";
import { Play, Star, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { useAction } from "@/hooks/use-action";
import { useKey } from "@/hooks/use-key";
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
import { usePref } from "@/hooks/use-pref";
import { SCOPE_PREF_KEY } from "@/lib/scope-pref-keys";
import { useAuth } from "@/components/auth-context";
import { config } from "@/config/client";
import { useConsumeRestore, useExplore, type SqlHistoryEntry } from "../explore-context";
import type { BlockSpec, DbEngine, QueryResult, SqlDialect } from "@/lib/types";
import { requiresFederation } from "@/lib/types";
import { dialectForEngines } from "@/lib/query-target";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { blockViewKey } from "@/lib/types/dashboard";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";

// Given directly (not via props/URL state) so a just-restored/just-loaded
// query can run immediately without waiting a render for setState to land.
interface RunOverrides {
  sql: string;
  selectedNames: string[];
}

export function SqlTab() {
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const { isEditor } = useAuth();

  const [selectedNames, setSelectedNames, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [sql, setSql] = useState("");

  const connectionsByName = useConnectionsByName(selectedNames);
  const enginesOf = (names: string[]): DbEngine[] =>
    names.map((n) => connectionsByName.get(n)?.engine).filter((e): e is DbEngine => !!e);

  useConsumeRestore(pendingRestoreSql, consumeRestoreSql, (entry: SqlHistoryEntry) => {
    setSelectedNames(entry.connections);
    setSql(entry.text);
  });

  const canRun = selectedNames.length > 0;
  const federated = requiresFederation(enginesOf(selectedNames));
  const editorDialect: SqlDialect = federated
    ? "duckdb"
    : enginesOf(selectedNames)[0] === "mysql"
      ? "mysql"
      : "postgres";
  const completion = useSqlCompletionSchema(selectedNames);

  const [result, setResult] = useState<QueryResult | null>(null);
  const [exporting, setExporting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const [pickedViewKey, setPickedViewKey] = useState<string | null>(null);

  useEffect(() => {
    setPickedViewKey(null);
  }, [result]);

  const suggestions = useMemo(() => (result ? suggestCharts(result) : []), [result]);

  const active = useMemo(() => {
    if (!result) return null;
    const tableSuggestion = suggestions.find((s) => s.view.kind === "table") ?? suggestions.at(-1);
    if (pickedViewKey === null) return tableSuggestion;
    return suggestions.find((s) => blockViewKey(s.view) === pickedViewKey) ?? tableSuggestion;
  }, [result, suggestions, pickedViewKey]);

  // Saving turns the current SQL + its result into a one-block page. The view
  // is picked from the active selected visualization, ensuring the page opens
  // matching exactly what is shown on screen.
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
          linkTo: null,
          cacheSeconds: null,
        }
      : null;

  const runAction = useAction(async (overrides: RunOverrides | undefined, signal) => {
    const runSql = overrides?.sql ?? sql;
    const runSelectedNames = overrides?.selectedNames ?? selectedNames;
    const runCanRun = runSelectedNames.length > 0;
    const runFederated = requiresFederation(enginesOf(runSelectedNames));

    if (!runCanRun || !runSql.trim()) return;
    recordHistory({
      type: "sql",
      text: runSql,
      mode: runFederated ? "federated" : "single",
      connections: runSelectedNames,
    });
    setError(null);
    try {
      const body = await request.post<QueryResult>(
        "/api/query",
        {
          target: runFederated ? "federated" : "single",
          connections: runSelectedNames,
          sql: runSql,
          dialect: dialectForEngines(runFederated ? "federated" : "single", enginesOf(runSelectedNames)),
        },
        { signal },
      );
      setResult(body);
    } catch (e) {
      setResult(null);
      if (!isAbortError(e)) setError(e instanceof Error ? e.message : String(e));
    }
  });

  useKey("Enter", () => runAction(undefined), { meta: true });

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-start gap-1">
            <div className="min-w-40 flex-1">
              <ConnectionScopePicker
                value={selectedNames}
                onChange={setSelectedNames}
                autoSelectFirst={!scopeLoading}
              />
            </div>
          </div>
          {selectedNames.length > 1 && (
            <p className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Each connection is attached under its own name — address tables as{" "}
              <code className="code">connection.schema.table</code>.
            </p>
          )}
          <SqlEditor
            value={sql}
            onChange={setSql}
            placeholder={
              selectedNames.length > 1
                ? "select * from conn1.public.users u join conn2.public.orders o on …"
                : "select * from …"
            }
            minRows={3}
            dialect={editorDialect}
            schema={completion.schema}
            defaultSchema={completion.defaultSchema}
          />
          <div className="flex items-center gap-2">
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
            {/* Saves the query as a dashboard — an editor+ write. */}
            {isEditor && (
              <Button size="sm" variant="secondary" onClick={() => setSaveOpen(true)} disabled={!canRun || !sql.trim()}>
                <Star className="size-3.5" />
                Save
              </Button>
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
            <div className="h-[65vh] min-h-[340px] flex flex-col min-h-0">
              {active.view.kind === "table" ? (
                <ResultGrid result={result} maxHeight="65vh" />
              ) : (
                <BlockRenderer
                  spec={{
                    title: "",
                    query: {
                      target: federated ? "federated" : "single",
                      connections: selectedNames,
                      sql,
                      dialect: federated
                        ? "duckdb"
                        : ((connectionsByName.get(selectedNames[0])?.engine ?? "postgres") as SqlDialect),
                    },
                    view: active.view,
                    linkTo: null,
                    cacheSeconds: null,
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
        <ExportDialog
          source={{ kind: "result", result, filename: "query-result.csv" }}
          onClose={() => setExporting(false)}
        />
      )}
    </div>
  );
}
