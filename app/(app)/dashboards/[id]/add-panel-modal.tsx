"use client";

// Add a panel to a dashboard, either grid or solo — describe it in English
// (AI) or write the SQL directly, preview the result, then save. Split out of
// grid-view.tsx because the solo view needs it too, for the "add your one
// panel" empty state a fresh solo dashboard starts in.
import { useEffect, useRef, useState } from "react";
import type { BlockSpec, DashboardVariable, QueryResult, SqlDialect } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { feature } from "@/components/feature-flags";
import { useConnections } from "@/components/connections/use-connections";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettingsPopover, type AiSettingsValue } from "@/components/ai/ai-settings-popover";
import { stream } from "@/components/ai/ai-stream";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/is-abort-error";
import { useSignal } from "@/hooks/use-signal";
import { usePref } from "@/hooks/use-pref";
import { aiScopedPrefKey } from "@/lib/ai-pref-keys";
import { AI_MAX_EXPLORATION_STEPS, AI_TEMPERATURE_DEFAULT } from "@/config";
import { SpecControls } from "@/components/charts/spec-controls";
import { ResultGrid as PreviewResultGrid } from "@/components/charts/result-grid";
import { DataSelect } from "@/components/ui/data-select";
import { SqlEditor, SqlCode } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";

const SQL_TARGET_OPTIONS: { value: "single" | "federated"; label: string }[] = [
  { value: "single", label: "single" },
  { value: "federated", label: "federated" },
];

interface BlockPreview {
  spec: BlockSpec;
  result?: QueryResult;
  error?: string;
}

export function AddPanelModal({
  variables,
  onAdd,
  onClose,
}: {
  variables: DashboardVariable[];
  onAdd: (spec: BlockSpec) => Promise<void> | void;
  onClose: () => void;
}) {
  const aiEnabled = feature("ai");
  const [tab, setTab] = useState<"ai" | "sql">(aiEnabled ? "ai" : "sql");
  const [prompt, setPrompt] = useState("");
  const [scope, setScope] = useState<string[]>([]);
  const [sql, setSql] = useState("");
  const [sqlTarget, setSqlTarget] = useState<"single" | "federated">("single");
  const [sqlConns, setSqlConns] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<BlockPreview | null>(null);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const generateSignal = useSignal();
  const runSqlSignal = useSignal();

  const { data: connectionList = [] } = useConnections();
  const catalogConnections = connectionList;
  const connections = catalogConnections.map((c) => c.name);
  const sqlConnections = catalogConnections
    .filter((c) => c.engine === "postgres" || c.engine === "mysql")
    .map((c) => c.name);

  const firstConnection = connections[0];
  const defaultedScope = useRef(false);
  useEffect(() => {
    if (!defaultedScope.current && firstConnection) {
      defaultedScope.current = true;
      setScope([firstConnection]);
    }
  }, [firstConnection]);

  // Narrows scope to specific schemas — postgres only (see filterCatalogSchemas).
  const { singleConnection, singleConnectionInfo, scopeIds, schemaScope, setSchemaScope } = useAiScopePrefs(scope);
  const singleConnectionEngine = singleConnectionInfo?.engine;

  const settingKey = (name: string) => aiScopedPrefKey(name, scopeIds, schemaScope);
  const [settings, setSettings] = usePref<AiSettingsValue>(settingKey("settings"), {
    autoDetectRelations: false,
    maxExplorationSteps: AI_MAX_EXPLORATION_STEPS,
    temperature: AI_TEMPERATURE_DEFAULT,
  });

  const dialectFor = (target: "single" | "federated", conns: string[]): SqlDialect => {
    if (target === "federated") return "duckdb";
    const conn = catalogConnections.find((c) => c.name === conns[0]);
    return conn?.engine === "mysql" ? "mysql" : "postgres";
  };

  const generate = async () => {
    if (scope.length === 0) return;
    setBusy(true);
    setPreview(null);
    setTrace(INITIAL_TRACE);
    let spec: BlockSpec | null = null;
    try {
      for await (const event of stream<BlockSpec>(
        "/api/ai/chart",
        {
          prompt,
          connections: scope,
          variables: variables.length ? variables : undefined,
          autoDetectRelations: settings.autoDetectRelations,
          maxExplorationSteps: settings.maxExplorationSteps,
          temperature: settings.temperature,
          schemas: schemaScope.length ? schemaScope : undefined,
        },
        generateSignal(),
      )) {
        const label = traceLabelFor(event);
        if (label) {
          setTrace((t) => appendTraceStep(t, label));
        } else if (event.type === "plan") {
          spec = event.plan;
          setPreview({ spec: event.plan });
          setSql(event.plan.query.sql);
          setSqlTarget(event.plan.query.target);
          setSqlConns(event.plan.query.connections);
        } else if (event.type === "result") {
          setPreview({ spec: spec ?? emptySpec(), result: event.result });
        } else if (event.type === "error") {
          setPreview({ spec: spec ?? emptySpec(), error: event.message });
        }
      }
    } catch (e) {
      setPreview({ spec: spec ?? emptySpec(), error: isAbortError(e) ? "Stopped." : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const emptySpec = (): BlockSpec => {
    const conns = sqlConns.length ? sqlConns : sqlConnections.slice(0, 1);
    return {
      title: "New panel",
      view: { kind: "table", columns: null },
      query: {
        target: sqlTarget,
        connections: conns,
        sql,
        dialect: dialectFor(sqlTarget, conns),
      },
      linkTo: null,
      cacheSeconds: null,
    };
  };

  const runSql = async () => {
    setBusy(true);
    const spec =
      preview?.spec && tab === "sql"
        ? {
            ...preview.spec,
            query: {
              ...preview.spec.query,
              sql,
              target: sqlTarget,
              connections: sqlConns,
              dialect: dialectFor(sqlTarget, sqlConns),
            },
          }
        : emptySpec();
    try {
      const body = await request.post<QueryResult>(
        "/api/query",
        {
          target: spec.query.target,
          connections: spec.query.connections,
          sql: substituteVariables(spec.query.sql, variables),
          dialect: spec.query.dialect,
        },
        { signal: runSqlSignal() },
      );
      setPreview({ spec, result: body });
    } catch (e) {
      if (!isAbortError(e)) setPreview({ spec, error: e instanceof Error ? e.message : String(e) });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!preview?.spec) return;
    await onAdd(preview.spec);
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 flex flex-col p-5">
          <Tabs
            value={tab}
            onValueChange={(v) => setTab(v as "ai" | "sql")}
            className="flex-1 min-h-0 flex flex-col min-w-0"
          >
            {aiEnabled && (
              <TabsList className="mb-4 shrink-0">
                <TabsTrigger value="ai">✦ Describe it</TabsTrigger>
                <TabsTrigger value="sql">From SQL</TabsTrigger>
              </TabsList>
            )}

            <TabsContent value="ai" className="flex-1 min-h-0 overflow-y-auto scrollbar-thin pr-8">
              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <div className="min-w-64 flex-1">
                  <ConnectionScopePicker value={scope} onChange={setScope} />
                </div>
                {singleConnection && singleConnectionEngine === "postgres" && (
                  <SchemaScopePicker
                    connectionName={singleConnection}
                    value={schemaScope}
                    onChange={setSchemaScope}
                    className="min-w-48"
                  />
                )}
                <AiSettingsPopover value={settings} onChange={setSettings} />
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder='e.g. "revenue by month, split by order status" or "orders per customer country" (cross-DB)'
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && generate()}
                />
                {busy ? (
                  <Button variant="secondary" onClick={generateSignal.abort}>
                    Stop
                  </Button>
                ) : (
                  <Button disabled={!prompt.trim() || scope.length === 0} onClick={generate}>
                    Generate
                  </Button>
                )}
              </div>
              <AgentTrace steps={trace} running={busy} />

              {preview && (
                <div className="border-t border-border pt-4 mt-4 space-y-4">
                  {preview.error ? (
                    <div
                      className="rounded-md border px-3 py-2.5 text-[13px]"
                      style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                    >
                      {preview.error}
                      {preview.spec.query.sql && <SqlCode sql={preview.spec.query.sql} className="mt-2 text-[12px]" />}
                    </div>
                  ) : (
                    <div className="flex flex-col lg:flex-row gap-5 lg:items-start">
                      <div className="flex-1 min-w-0 space-y-4">
                        {preview.spec.query.sql && (
                          <div className="space-y-1.5">
                            <div
                              className="text-[11px] font-semibold tracking-wide uppercase"
                              style={{ color: "var(--muted-foreground-faint)" }}
                            >
                              Generated SQL
                            </div>
                            <SqlCode sql={preview.spec.query.sql} className="text-[12px]" />
                          </div>
                        )}

                        {preview.result && (
                          <div className="space-y-2">
                            <div
                              className="text-[11px] font-semibold tracking-wide uppercase"
                              style={{ color: "var(--muted-foreground-faint)" }}
                            >
                              Chart Preview
                            </div>
                            <div className="panel p-3 min-w-0" style={{ background: "var(--background)" }}>
                              <div className="text-[13px] font-medium mb-2">{preview.spec.title}</div>
                              <BlockRenderer spec={preview.spec} result={preview.result} height={280} />
                              <details className="mt-2">
                                <summary
                                  className="text-[12px] cursor-pointer"
                                  style={{ color: "var(--muted-foreground-faint)" }}
                                >
                                  Result Data
                                </summary>
                                <PreviewResultGrid result={preview.result} maxRows={20} />
                              </details>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="w-full lg:w-72 lg:shrink-0 space-y-3 lg:sticky lg:top-0">
                        {preview.result && (
                          <SpecControls
                            spec={preview.spec}
                            result={preview.result}
                            onChange={(spec) => setPreview((p) => (p ? { ...p, spec } : p))}
                          />
                        )}
                        <AsyncButton className="w-full justify-center" disabled={!preview.result} onClick={save}>
                          Add panel
                        </AsyncButton>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </TabsContent>

            <TabsContent value="sql" className="flex-1 min-h-0 flex flex-col gap-4 min-w-0">
              <div className="shrink-0 space-y-2">
                <div
                  className="text-[11px] font-semibold tracking-wide uppercase"
                  style={{ color: "var(--muted-foreground-faint)" }}
                >
                  Data source
                </div>
                <div className="flex gap-2 items-center flex-wrap">
                  <DataSelect
                    items={SQL_TARGET_OPTIONS}
                    value={SQL_TARGET_OPTIONS.find((o) => o.value === sqlTarget) ?? null}
                    onChange={(o) => o && setSqlTarget(o.value)}
                    size="sm"
                    className="w-32"
                  />
                  {sqlConnections.map((c) => {
                    const active = sqlConns.includes(c);
                    return (
                      <Badge
                        key={c}
                        variant={active ? "default" : "outline"}
                        className={active ? undefined : "bg-muted"}
                        render={
                          <button
                            onClick={() =>
                              setSqlConns((s) =>
                                sqlTarget === "single" ? [c] : s.includes(c) ? s.filter((x) => x !== c) : [...s, c],
                              )
                            }
                          />
                        }
                      >
                        {c}
                      </Badge>
                    );
                  })}
                </div>
              </div>

              <div className="flex-1 min-h-0 flex flex-col lg:flex-row gap-5 min-w-0 overflow-y-auto lg:overflow-visible scrollbar-thin">
                <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
                  <div className="flex-1 min-h-0 panel p-3 flex flex-col" style={{ background: "var(--background)" }}>
                    <div
                      className="text-[11px] font-semibold tracking-wide uppercase mb-2 shrink-0"
                      style={{ color: "var(--muted-foreground-faint)" }}
                    >
                      Preview
                    </div>
                    <div className="flex-1 min-h-0 min-w-0 overflow-hidden flex flex-col">
                      {preview?.error ? (
                        <div
                          className="rounded-md border px-3 py-2.5 text-[13px] overflow-y-auto"
                          style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                        >
                          {preview.error}
                          {preview.spec.query.sql && (
                            <SqlCode sql={preview.spec.query.sql} className="mt-2 text-[12px]" />
                          )}
                        </div>
                      ) : preview?.result ? (
                        <div className="flex-1 min-h-0 flex flex-col">
                          <div className="text-[13px] font-medium mb-2 shrink-0">{preview.spec.title}</div>
                          <div className="flex-1 min-h-0 min-w-0">
                            <BlockRenderer spec={preview.spec} result={preview.result} height="100%" />
                          </div>
                          <details className="mt-2 shrink-0">
                            <summary
                              className="text-[12px] cursor-pointer"
                              style={{ color: "var(--muted-foreground-faint)" }}
                            >
                              SQL & data
                            </summary>
                            <div className="max-h-40 overflow-y-auto mt-1 space-y-2">
                              <SqlCode sql={preview.spec.query.sql} className="text-[12px]" />
                              <PreviewResultGrid result={preview.result} maxRows={20} />
                            </div>
                          </details>
                        </div>
                      ) : (
                        <div
                          className="flex-1 flex items-center justify-center text-[13px]"
                          style={{ color: "var(--muted-foreground)" }}
                        >
                          Run a preview to see your chart here.
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="shrink-0 space-y-2">
                    <SqlEditor
                      placeholder={
                        sqlTarget === "federated"
                          ? "SELECT … FROM conn_a.public.t JOIN conn_b.public.u ON …"
                          : "SELECT … FROM schema.table …"
                      }
                      value={sql}
                      onChange={setSql}
                      minRows={5}
                    />
                    {/* Runs against a customer database, so it gets the same
                        way out the Generate button has. */}
                    <AsyncButton
                      disabled={!sql.trim() || sqlConns.length === 0}
                      onClick={runSql}
                      onCancel={runSqlSignal.abort}
                      cancelLabel="Cancel query"
                    >
                      Run preview
                    </AsyncButton>
                  </div>
                </div>

                <div className="w-full lg:w-72 shrink-0 lg:min-h-0 flex flex-col gap-3">
                  <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto scrollbar-thin">
                    {preview?.result ? (
                      <SpecControls
                        spec={preview.spec}
                        result={preview.result}
                        onChange={(spec) => setPreview((p) => (p ? { ...p, spec } : p))}
                      />
                    ) : (
                      <div
                        className="panel p-3 text-[12px] text-center py-4"
                        style={{ background: "var(--background)", color: "var(--muted-foreground-faint)" }}
                      >
                        Options appear here once a preview has run.
                      </div>
                    )}
                  </div>
                  <AsyncButton className="w-full justify-center shrink-0" disabled={!preview?.result} onClick={save}>
                    Add panel
                  </AsyncButton>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
