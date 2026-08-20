"use client";

// /api/query runs raw SQL either against one relational connection in its
// own dialect ("single") or across several via an embedded DuckDB that
// ATTACHes each one read-only ("federated" — see lib/federation/duckdb.ts).
// Mongo has no native single-connection SQL dialect (registry.ts: dialect:
// null), so selecting a Mongo connection always runs through the federated
// DuckDB path under the hood, regardless of the mode toggle below.
import { useEffect, useMemo, useRef, useState } from "react";
import { Loader2, Play, Star, Download } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Input } from "@/components/ui/input";
import { SqlEditor } from "@/components/ui/sql-editor";
import { ResultGrid } from "@/components/charts/result-grid";
import { SaveDashboardDialog } from "@/app/(app)/save-dashboard-dialog";
import { suggestCharts } from "@/lib/charts/suggest";
import { useConnections, invalidateConnections } from "@/components/connections/use-connections";
import { useAuth } from "@/components/auth-context";
import { feature } from "@/components/feature-flags";
import { useConsumeRestore, useExplore, type SqlHistoryEntry, type SqlMode } from "@/app/(app)/explore/explore-context";
import type { BlockSpec, QueryResult, SqlDialect } from "@/lib/types";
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

export function SqlTab({ savedQueryId }: { savedQueryId?: string }) {
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const { data: connectionList = [] } = useConnections();
  const { isEditor } = useAuth();
  const [mode, setMode] = useState<SqlMode>("single");
  const connections = connectionList;

  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [sql, setSql] = useState("");

  // Selection here is mode-dependent (single-mode click replaces, federated
  // toggles — see toggleConnection below), which doesn't map onto a plain
  // multi-select, so this stays hand-rolled rather than going through
  // ChipSelect. It still gets the same "don't wrap forever" treatment once
  // there are enough connections to need it.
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

  const selected = connections.find((c) => c.name === selectedNames[0]) ?? null;
  const canRun = mode === "single" ? !!selected : selectedNames.length > 0;
  const federated =
    mode === "federated" ||
    selectedNames.some((n) => connections.find((c) => c.name === n)?.engine === "mongo");

  const [running, setRunning] = useState(false);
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
    const tableSuggestion = suggestions.find((s) => s.view.kind === "table") ?? suggestions[suggestions.length - 1];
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
            dialect: federated ? "duckdb" : (selected!.engine as SqlDialect),
          },
          view: active.view,
          linkTo: null,
          cacheSeconds: null,
        }
      : null;

  // Accepts overrides so a just-restored/just-loaded query can auto-run
  // without waiting a render for setMode/setSelectedNames/setSql's state
  // updates to land — the values passed in ARE what was just set, read
  // directly rather than through state that may not have committed yet.
  const run = async (overrides?: RunOverrides) => {
    const runSql = overrides?.sql ?? sql;
    const runMode = overrides?.mode ?? mode;
    const runSelectedNames = overrides?.selectedNames ?? selectedNames;
    const runSelected = connections.find((c) => c.name === runSelectedNames[0]) ?? null;
    const runCanRun = runMode === "single" ? !!runSelected : runSelectedNames.length > 0;
    const runFederated =
      runMode === "federated" ||
      runSelectedNames.some((n) => connections.find((c) => c.name === n)?.engine === "mongo");

    if (!runCanRun || !runSql.trim() || running) return;
    recordHistory({ type: "sql", text: runSql, mode: runMode, connections: runSelectedNames });
    setRunning(true);
    setError(null);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: runFederated ? "federated" : "single",
          connections: runSelectedNames,
          sql: runSql,
          dialect: runFederated ? "duckdb" : runSelected!.engine,
        }),
      });
      const body = await res.json();
      if (!res.ok) {
        setResult(null);
        setError(body.error ?? "Query failed");
      } else {
        setResult(body);
      }
    } catch (e) {
      setResult(null);
      setError(String(e));
    } finally {
      setRunning(false);
    }
  };

  const runRef = useRef(run);
  runRef.current = run;

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        e.preventDefault();
        runRef.current();
      }
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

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
                  "flex flex-wrap content-start gap-1",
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
            <Button
              size="sm"
              onClick={() => run()}
              disabled={!canRun || !sql.trim() || running}
              title="Run query (⌘Enter)"
            >
              {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              Run
              <span className="text-[10px] ml-1 opacity-60">⌘↵</span>
            </Button>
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
