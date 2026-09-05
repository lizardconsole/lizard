"use client";

// /api/query runs raw SQL either against one relational connection in its
// own dialect ("single") or across several via an embedded DuckDB that
// ATTACHes each one read-only ("federated" — see lib/federation/duckdb.ts).
// Mongo has no native single-connection SQL dialect (registry.ts: dialect:
// null), so selecting a Mongo connection always runs through the federated
// DuckDB path under the hood, regardless of the mode toggle below.
import { useEffect, useMemo, useRef, useState } from "react";
import { Play, Star, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { useAction } from "@/hooks/use-action";
import { useKey } from "@/hooks/use-key";
import { isAbortError } from "@/lib/is-abort-error";
import { request } from "@/lib/request";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { SqlEditor } from "@/components/ui/sql-editor";
import { ResultGrid } from "@/components/charts/result-grid";
import { SaveDashboardDialog } from "../../save-dashboard-dialog";
import { suggestCharts } from "@/lib/charts/suggest";
import { useConnections } from "@/components/connections/use-connections";
import { useAuth } from "@/components/auth-context";
import { feature } from "@/components/feature-flags";
import { useConsumeRestore, useExplore, type SqlHistoryEntry, type SqlMode } from "../explore-context";
import type { BlockSpec, DbEngine, QueryResult, SqlDialect } from "@/lib/types";
import { requiresFederation } from "@/lib/types";
import { dialectForEngines } from "@/lib/query-target";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { blockViewKey } from "@/lib/types/dashboard";
import { cn } from "@/lib/utils";
import { ViewSelector } from "@/components/charts/view-selector";
import { ExportDialog } from "@/components/export-dialog";

// Given directly (not via props/URL state) so a just-restored/just-loaded
// query can run immediately without waiting a render for setState to land.
interface RunOverrides {
  sql: string;
  mode: SqlMode;
  selectedNames: string[];
}

export function SqlTab() {
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const { data: connectionList = [] } = useConnections();
  const { isEditor } = useAuth();
  const [mode, setMode] = useState<SqlMode>("single");
  const connections = connectionList;

  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [sql, setSql] = useState("");

  const [connFilter, setConnFilter] = useState("");
  const CONN_FILTER_THRESHOLD = 12;
  const visibleConnections = connFilter.trim()
    ? connections.filter((c) => c.name.toLowerCase().includes(connFilter.trim().toLowerCase()))
    : connections;

  // Defaults to the first eligible connection once the catalog loads.
  const firstConnectionName = connections[0]?.name;
  const defaulted = useRef(false);
  useEffect(() => {
    if (!defaulted.current && firstConnectionName) {
      setSelectedNames([firstConnectionName]);
      defaulted.current = true;
    }
  }, [firstConnectionName]);

  useConsumeRestore(pendingRestoreSql, consumeRestoreSql, (entry: SqlHistoryEntry) => {
    setMode(entry.mode);
    setSelectedNames(entry.connections);
    setSql(entry.text);
    defaulted.current = true; // a restored pick overrides the first-connection default
  });

  // Single-connection mode: a chip click replaces the selection. Federated
  // mode: a chip click toggles that connection in/out of the attach set.
  const toggleConnection = (name: string) => {
    if (mode === "single") {
      setSelectedNames([name]);
    } else {
      setSelectedNames((prev) => (prev.includes(name) ? prev.filter((n) => n !== name) : [...prev, name]));
    }
  };

  // collapse a multi-selection down to one when leaving federated mode
  const switchMode = (next: SqlMode) => {
    setMode(next);
    if (next === "single") setSelectedNames((prev) => prev.slice(0, 1));
  };

  const engineByName = useMemo(() => new Map(connections.map((c) => [c.name, c.engine as DbEngine])), [connections]);
  const selected = connections.find((c) => c.name === selectedNames[0]) ?? null;
  const canRun = mode === "single" ? !!selected : selectedNames.length > 0;
  const enginesOf = (names: string[]): DbEngine[] =>
    names.map((n) => engineByName.get(n)).filter((e): e is DbEngine => !!e);
  const federated = mode === "federated" || requiresFederation(enginesOf(selectedNames));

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
    result && (selected || federated) && active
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
    const runMode = overrides?.mode ?? mode;
    const runSelectedNames = overrides?.selectedNames ?? selectedNames;
    const runSelected = connections.find((c) => c.name === runSelectedNames[0]) ?? null;
    const runCanRun = runMode === "single" ? !!runSelected : runSelectedNames.length > 0;
    const runFederated = runMode === "federated" || requiresFederation(enginesOf(runSelectedNames));

    if (!runCanRun || !runSql.trim()) return;
    recordHistory({ type: "sql", text: runSql, mode: runMode, connections: runSelectedNames });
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
            <Chip
              active={mode === "federated"}
              onClick={() => switchMode(mode === "federated" ? "single" : "federated")}
            >
              federate
            </Chip>
            <div className="min-w-40 flex-1">
              {connections.length > CONN_FILTER_THRESHOLD && (
                <Input
                  value={connFilter}
                  onChange={(e) => setConnFilter(e.target.value)}
                  placeholder={`Filter ${connections.length} connections…`}
                  className="mb-1.5 h-7 text-[12.5px]"
                />
              )}
              <div
                className={cn(
                  "flex flex-wrap content-start gap-1 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin",
                  connections.length > CONN_FILTER_THRESHOLD && "max-h-40 overflow-y-auto scrollbar-thin",
                )}
              >
                {visibleConnections.length === 0 && (
                  <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
                    No matches.
                  </p>
                )}
                {visibleConnections.map((c) => (
                  <Chip
                    key={c.id}
                    active={selectedNames.includes(c.name)}
                    onClick={() => toggleConnection(c.name)}
                    className="shrink-0"
                  >
                    {c.name}
                  </Chip>
                ))}
              </div>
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
              {feature("export") && (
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
                      dialect: federated ? "duckdb" : (selected!.engine as SqlDialect),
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
