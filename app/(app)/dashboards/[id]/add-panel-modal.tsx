"use client";

import { useState } from "react";
import type { BlockSpec, DashboardVariable, DbEngine, QueryResult, SqlDialect } from "@/lib/types";
import { requiresFederation } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName } from "@/components/connections/use-connections";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { stream } from "@/components/ai/ai-stream";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { FixQueryButton } from "@/components/ai/fix-query-button";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { useSignal } from "@/hooks/use-signal";
import { usePref } from "@/hooks/use-pref";
import { SCOPE_PREF_KEY, aiScopedPrefKey } from "@/lib/scope-pref-keys";
import { config } from "@/config/client";
import { SpecControls } from "@/components/charts/spec-controls";
import { ResultGrid as PreviewResultGrid } from "@/components/charts/result-grid";
import { ConnectionsUsedBadge } from "@/components/charts/connections-used-badge";
import { SectionDivider, SectionLabel } from "@/components/charts/panel-editor-sections";
import { SqlEditor, SqlCode } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";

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
  const aiEnabled = config.features.ai;
  const [tab, setTab] = useState<"ai" | "sql">(aiEnabled ? "ai" : "sql");
  const [prompt, setPrompt] = useState("");
  const [scope, setScope, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [sql, setSql] = useState("");
  const [sqlConns, setSqlConns] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<BlockPreview | null>(null);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const generateSignal = useSignal();
  const runSqlSignal = useSignal();

  const knownConnectionNames = [...new Set([...sqlConns, ...scope])];
  const sqlConnectionsByName = useConnectionsByName(knownConnectionNames);
  const targetFor = (conns: string[]): "single" | "federated" =>
    requiresFederation(conns.map((n) => sqlConnectionsByName.get(n)?.engine).filter((e): e is DbEngine => !!e))
      ? "federated"
      : "single";
  const sqlTarget = targetFor(sqlConns);

  // Narrows scope to specific schemas — postgres only (see filterCatalogSchemas).
  const { singleConnection, singleConnectionInfo, scopeIds, schemaScope, setSchemaScope } = useAiScopePrefs(scope);
  const singleConnectionEngine = singleConnectionInfo?.engine;

  const settingKey = (name: string) => aiScopedPrefKey(name, scopeIds, schemaScope);
  const [settings, setSettings] = useState<AiSettingsValue>();

  const dialectFor = (conns: string[]): SqlDialect => {
    if (targetFor(conns) === "federated") return "duckdb";
    return (sqlConnectionsByName.get(conns[0])?.engine as SqlDialect) ?? "postgres";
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
          ...settings,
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
    const conns = sqlConns.length ? sqlConns : scope;
    return {
      title: "New panel",
      view: { kind: "table", columns: null },
      query: {
        target: targetFor(conns),
        connections: conns,
        sql,
        dialect: dialectFor(conns),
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
              dialect: dialectFor(sqlConns),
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

  const onSqlFixed = (fixed: BlockSpec["query"]) => {
    setSql(fixed.sql);
    setSqlConns(fixed.connections);
    setPreview((p) => (p ? { ...p, spec: { ...p.spec, query: { ...p.spec.query, ...fixed } } } : p));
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
              <>
                <TabsList>
                  <TabsTrigger value="ai">✦ Describe it</TabsTrigger>
                  <TabsTrigger value="sql">From SQL</TabsTrigger>
                </TabsList>
                <SectionDivider />
              </>
            )}

            <TabsContent
              value="ai"
              className="flex-1 min-h-0 flex flex-col lg:flex-row gap-5 min-w-0 overflow-y-auto lg:overflow-visible scrollbar-thin"
            >
              <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
                <div className="flex-1 min-h-0 flex flex-col p-3">
                  <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
                    <SectionLabel>Preview</SectionLabel>
                    {preview?.spec.query.connections.length ? (
                      <ConnectionsUsedBadge names={preview.spec.query.connections} />
                    ) : null}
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
                        Generate to see your chart here.
                      </div>
                    )}
                  </div>
                </div>

                <SectionDivider />

                <div className="shrink-0 space-y-2">
                  <SectionLabel>Data source</SectionLabel>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="min-w-64 flex-1">
                      <ConnectionScopePicker value={scope} onChange={setScope} autoSelectFirst={!scopeLoading} />
                    </div>
                    {singleConnection && singleConnectionEngine === "postgres" && (
                      <SchemaScopePicker
                        connectionName={singleConnection}
                        value={schemaScope}
                        onChange={setSchemaScope}
                        className="min-w-48"
                      />
                    )}
                    <AiSettings prefKey={settingKey("settings")} onChange={setSettings} />
                  </div>
                  <Input
                    placeholder='e.g. "revenue by month, split by order status" or "orders per customer country" (cross-DB)'
                    value={prompt}
                    onChange={(e) => setPrompt(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && generate()}
                  />
                </div>

                <div className="mt-auto shrink-0 space-y-2">
                  <SectionDivider />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <AgentTrace steps={trace} running={busy} className="order-first flex-1 min-w-0 text-left" />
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
                </div>
              </div>

              <div className="w-full lg:w-72 shrink-0 lg:min-h-0 flex flex-col gap-3 lg:border-l lg:border-border lg:pl-5">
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
                <div className="mt-auto shrink-0 space-y-2">
                  <SectionDivider />
                  <AsyncButton className="w-full justify-center" disabled={!preview?.result} onClick={save}>
                    Add panel
                  </AsyncButton>
                </div>
              </div>
            </TabsContent>

            <TabsContent
              value="sql"
              className="flex-1 min-h-0 flex flex-col lg:flex-row gap-5 min-w-0 overflow-y-auto lg:overflow-visible scrollbar-thin"
            >
              <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
                <div className="flex-1 min-h-0 flex flex-col p-3">
                  <div className="flex items-center justify-between gap-2 mb-2 shrink-0">
                    <SectionLabel>Preview</SectionLabel>
                    {sqlConns.length > 0 && <ConnectionsUsedBadge names={sqlConns} />}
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

                <SectionDivider />

                <div className="shrink-0 space-y-2">
                  <SectionLabel>Data source</SectionLabel>
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <ConnectionScopePicker
                      value={sqlConns}
                      onChange={setSqlConns}
                      autoSelectFirst
                      className="max-w-md flex-1"
                    />
                    {aiEnabled && <AiSettings prefKey={settingKey("settings")} onChange={setSettings} />}
                  </div>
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
                </div>

                <div className="mt-auto shrink-0 space-y-2">
                  <SectionDivider />
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    {preview?.error && aiEnabled && (
                      <FixQueryButton
                        title={preview.spec.title}
                        query={{ ...preview.spec.query, sql, connections: sqlConns, target: sqlTarget }}
                        error={preview.error}
                        settings={settings}
                        onFixed={onSqlFixed}
                        onError={(message) => setPreview((p) => (p ? { ...p, error: message } : p))}
                      />
                    )}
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
              </div>

              <div className="w-full lg:w-72 shrink-0 lg:min-h-0 flex flex-col gap-3 lg:border-l lg:border-border lg:pl-5">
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
                <div className="mt-auto shrink-0 space-y-2">
                  <SectionDivider />
                  <AsyncButton className="w-full justify-center" disabled={!preview?.result} onClick={save}>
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
