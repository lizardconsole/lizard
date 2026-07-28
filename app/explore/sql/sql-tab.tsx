"use client";

// /api/query runs raw SQL either against one relational connection in its
// own dialect ("single") or across several via an embedded DuckDB that
// ATTACHes each one read-only ("federated" — see lib/federation/duckdb.ts).
// Mongo has no native single-connection SQL dialect (registry.ts: dialect:
// null), so selecting a Mongo connection always runs through the federated
// DuckDB path under the hood, regardless of the mode toggle below.
import { useEffect, useRef, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2, Play, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { SqlEditor } from "@/components/ui/sql-editor";
import { ResultGrid } from "@/app/explore/ai/result-grid";
import { SaveQueryDialog } from "@/app/explore/save-query-dialog";
import { useCatalog } from "@/components/browse/use-catalog";
import { useConsumeRestore, useExplore, type SqlHistoryEntry, type SqlMode } from "@/app/explore/explore-context";
import type { QueryResult, SavedQuery } from "@/lib/types";

// Given directly (not via props/URL state) so a just-restored/just-loaded
// query can run immediately without waiting a render for setState to land.
interface RunOverrides {
  sql: string;
  mode: SqlMode;
  selectedNames: string[];
}

export function SqlTab({ savedQueryId }: { savedQueryId?: string }) {
  const { recordHistory, pendingRestoreSql, consumeRestoreSql } = useExplore();
  const { data: catalog } = useCatalog();
  const [mode, setMode] = useState<SqlMode>("single");
  const connections = (catalog?.connections ?? []).filter((c) => !c.error);

  const [selectedNames, setSelectedNames] = useState<string[]>([]);
  const [sql, setSql] = useState("");

  // Defaults to the first eligible connection once the catalog loads.
  const firstConnectionName = connections[0]?.connectionName;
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

  // Route-driven saved-query replay (/explore/sql/[savedQueryId]) — fetching
  // by id (rather than trusting anything passed through client state) is what
  // makes this survive a reload/bookmark/back-navigation: the URL alone is
  // enough to reproduce the exact same result every time.
  const { data: savedQuery } = useQuery<SavedQuery | null>({
    queryKey: ["saved-query", savedQueryId],
    queryFn: async () => {
      const res = await fetch(`/api/saved-queries/${savedQueryId}`);
      return res.ok ? res.json() : null;
    },
    enabled: !!savedQueryId,
  });
  // Waits for the catalog (connections is empty until then) before prefilling
  // + auto-running, and only does so once per id even if this re-renders.
  const autoRanId = useRef<string | null>(null);
  useEffect(() => {
    if (!savedQuery || connections.length === 0) return;
    if (autoRanId.current === savedQuery.id) return;
    autoRanId.current = savedQuery.id;
    setMode(savedQuery.target);
    setSelectedNames(savedQuery.connections);
    setSql(savedQuery.sql);
    defaulted.current = true;
    run({ sql: savedQuery.sql, mode: savedQuery.target, selectedNames: savedQuery.connections });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [savedQuery, connections.length]);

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

  const selected = connections.find((c) => c.connectionName === selectedNames[0]) ?? null;
  const canRun = mode === "single" ? !!selected : selectedNames.length > 0;
  const federated =
    mode === "federated" ||
    selectedNames.some((n) => connections.find((c) => c.connectionName === n)?.engine === "mongo");

  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saveOpen, setSaveOpen] = useState(false);
  const qc = useQueryClient();

  // Accepts overrides so a just-restored/just-loaded query can auto-run
  // without waiting a render for setMode/setSelectedNames/setSql's state
  // updates to land — the values passed in ARE what was just set, read
  // directly rather than through state that may not have committed yet.
  const run = async (overrides?: RunOverrides) => {
    const runSql = overrides?.sql ?? sql;
    const runMode = overrides?.mode ?? mode;
    const runSelectedNames = overrides?.selectedNames ?? selectedNames;
    const runSelected = connections.find((c) => c.connectionName === runSelectedNames[0]) ?? null;
    const runCanRun = runMode === "single" ? !!runSelected : runSelectedNames.length > 0;
    const runFederated =
      runMode === "federated" ||
      runSelectedNames.some((n) => connections.find((c) => c.connectionName === n)?.engine === "mongo");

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

  return (
    <div className="space-y-3">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            <Chip
              active={mode === "federated"}
              onClick={() => switchMode(mode === "federated" ? "single" : "federated")}
            >
              federate
            </Chip>
            {connections.map((c) => (
              <Chip
                key={c.connectionId}
                active={selectedNames.includes(c.connectionName)}
                onClick={() => toggleConnection(c.connectionName)}
              >
                {c.connectionName}
              </Chip>
            ))}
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
            <Button size="sm" onClick={() => run()} disabled={!canRun || !sql.trim() || running}>
              {running ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />}
              Run
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setSaveOpen(true)} disabled={!canRun || !sql.trim()}>
              <Star className="size-3.5" />
              Save
            </Button>
          </div>
        </CardContent>
      </Card>
      {error && (
        <p className="text-[13px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      {result && <ResultGrid result={result} maxHeight="65vh" />}
      <SaveQueryDialog
        open={saveOpen}
        onOpenChange={setSaveOpen}
        onSave={async ({ name, shared, tags }) => {
          const res = await fetch("/api/saved-queries", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              name,
              nlPrompt: null,
              target: federated ? "federated" : "single",
              connections: selectedNames,
              sql,
              dialect: federated ? "duckdb" : selected!.engine,
              shared,
              tags,
            }),
          });
          if (!res.ok) {
            const body = await res.json().catch(() => ({}));
            throw new Error(body.error ?? "Couldn't save query");
          }
          qc.invalidateQueries({ queryKey: ["saved-queries"] });
        }}
      />
    </div>
  );
}
