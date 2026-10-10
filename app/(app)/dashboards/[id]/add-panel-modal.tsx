"use client";

import { toast } from "sonner";
import { useMemo, useState } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import { Sparkles } from "lucide-react";
import type { AiChartEvent, BlockSpec, DashboardVariable, QueryResult, QueryTarget, SqlDialect } from "@/lib/types";
import { resolveQueryTarget } from "@/lib/query-target";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { useConnectionsByName } from "@/components/connections/use-connections";
import { useSqlCompletionSchema } from "@/components/browse/use-sql-completion";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { FixAiSettings, FixQueryButton } from "@/components/ai/fix-query-button";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { useSignal } from "@/hooks/signal";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY, genKey } from "@/lib/gen-key";
import { config } from "@/config/client";
import { SpecControls } from "@/components/charts/spec-controls";
import { ResultGrid as PreviewResultGrid } from "@/components/charts/result-grid";
import { SectionLabel } from "@/components/charts/panel-editor-sections";
import { PanelShell } from "@/components/charts/panel-shell";
import { SqlEditor, SqlCode } from "@/components/ui/sql-editor";
import { substituteVariables } from "@/lib/dashboard-variables";
import { EMPTY_ARRAY } from "@/lib/utils";
import { validatePanelSpec } from "./validate-panel-spec";

interface BlockPreview {
  spec: BlockSpec;
  result?: QueryResult;
  error?: string;
}

interface Draft {
  sql: string;
  sqlConns: string[];
  title: string;
}

interface PreviewBodyProps {
  preview: BlockPreview | null;
  emptyMessage: string;
}

function PreviewBody({ preview, emptyMessage }: PreviewBodyProps) {
  if (preview?.error) {
    return (
      <div
        className="rounded-md border px-3 py-2.5 text-[13px] overflow-y-auto"
        style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
      >
        {preview.error}
        {preview.spec.query.sql && <SqlCode sql={preview.spec.query.sql} className="mt-2 text-[12px]" />}
      </div>
    );
  }
  if (preview?.result) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        <div className="flex-1 min-h-0 min-w-0">
          <BlockRenderer spec={preview.spec} result={preview.result} height="100%" />
        </div>
        <details className="mt-2 shrink-0">
          <summary className="text-[12px] cursor-pointer" style={{ color: "var(--muted-foreground-faint)" }}>
            SQL & data
          </summary>
          <div className="max-h-40 overflow-y-auto mt-1 space-y-2">
            <SqlCode sql={preview.spec.query.sql} className="text-[12px]" />
            <PreviewResultGrid result={preview.result} maxRows={20} />
          </div>
        </details>
      </div>
    );
  }
  return (
    <div className="flex-1 flex items-center justify-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
      {emptyMessage}
    </div>
  );
}

interface OptionsSidebarProps {
  preview: BlockPreview | null;
  onChange(spec: BlockSpec): void;
}

function OptionsSidebar({ preview, onChange }: OptionsSidebarProps) {
  return preview?.result ? (
    <SpecControls spec={preview.spec} result={preview.result} onChange={onChange} />
  ) : (
    <div className="h-full flex items-center justify-center text-center text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
      Options appear here once a preview has run.
    </div>
  );
}

interface AddPanelModalProps {
  variables: DashboardVariable[];
  onAdd(spec: BlockSpec): Promise<void> | void;
  onClose(): void;
}

export function AddPanelModal({ variables, onAdd, onClose }: AddPanelModalProps) {
  const aiEnabled = config.features.ai;
  const [tab, setTab] = useState<"ai" | "sql">(aiEnabled ? "ai" : "sql");
  const [prompt, setPrompt] = useState("");
  const [scope, setScope, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, EMPTY_ARRAY);
  const [draft, setDraft] = useImmerState<Draft>({ sql: "", sqlConns: [], title: "New panel" });
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useImmerState<BlockPreview | null>(null);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [dbml, setDbml] = useState<string>("");
  const generateSignal = useSignal();
  const runSqlSignal = useSignal();

  const knownConnectionNames = [...new Set([...draft.sqlConns, ...scope])];
  const sqlConnectionsByName = useConnectionsByName(knownConnectionNames);
  const targetFor = (conns: string[]): QueryTarget => resolveQueryTarget(conns, sqlConnectionsByName).target;
  const sqlTarget = targetFor(draft.sqlConns);

  const { singleConnection, singleConnectionInfo, scopeIds, schemaScope, setSchemaScope } = useAiScopePrefs(scope);
  const singleConnectionEngine = singleConnectionInfo?.engine;

  const settingsKey = useMemo(() => genKey("ai", "settings", scopeIds, schemaScope), [scopeIds, schemaScope]);
  const [settings, setSettings] = useState<AiSettingsValue>();
  const fixSettingsKey = useMemo(() => genKey("ai", "fix-settings", draft.sqlConns), [draft.sqlConns]);
  const [fixSettings, setFixSettings] = useState<AiSettingsValue>();

  const dialectFor = (conns: string[]): SqlDialect => resolveQueryTarget(conns, sqlConnectionsByName).dialect;
  const sqlDialect = dialectFor(draft.sqlConns);
  const sqlCompletion = useSqlCompletionSchema(draft.sqlConns);

  const generate = async () => {
    if (scope.length === 0) return;
    setBusy(true);
    setPreview(() => null);
    setTrace(INITIAL_TRACE);
    setDbml("");
    let spec: BlockSpec | null = null;
    try {
      for await (const event of request.sse.post<AiChartEvent>(
        "/api/ai/chart",
        {
          prompt,
          connections: scope,
          variables: variables.length ? variables : undefined,
          ...settings,
          schemas: schemaScope.length ? schemaScope : undefined,
        },
        { signal: generateSignal() },
      )) {
        if (event.type === "dbml") {
          setDbml((d) => (d ? `${d}\n\n${event.dbml}` : event.dbml));
          continue;
        }
        const label = traceLabelFor(event);
        if (label) {
          const stepDbml = "dbml" in event && typeof event.dbml === "string" ? event.dbml : undefined;
          if (stepDbml) setDbml((d) => (d ? `${d}\n\n${stepDbml}` : stepDbml));
          setTrace((t) =>
            appendTraceStep(t, {
              label,
              type: event.type,
              name: "name" in event ? event.name : undefined,
              input: "input" in event ? event.input : undefined,
              output: "output" in event ? event.output : undefined,
              dbml: stepDbml,
            }),
          );
        } else if (event.type === "plan") {
          spec = event.plan;
          setPreview(() => ({ spec: event.plan }));
          setDraft((d) => {
            d.sql = event.plan.query.sql;
            d.sqlConns = event.plan.query.connections;
            d.title = event.plan.title;
          });
        } else if (event.type === "result") {
          setPreview(() => ({ spec: spec ?? emptySpec(), result: event.result }));
        } else if (event.type === "error") {
          setPreview(() => ({ spec: spec ?? emptySpec(), error: event.message }));
        }
      }
    } catch (e) {
      setPreview(() => ({ spec: spec ?? emptySpec(), error: isAbortError(e) ? "Stopped." : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const emptySpec = (): BlockSpec => {
    const conns = draft.sqlConns.length ? draft.sqlConns : scope;
    return {
      title: draft.title,
      view: { kind: "table" },
      query: {
        target: targetFor(conns),
        connections: conns,
        sql: draft.sql,
        dialect: dialectFor(conns),
      },
    };
  };

  const currentSqlSpec = (): BlockSpec =>
    preview?.spec && tab === "sql"
      ? {
          ...preview.spec,
          query: {
            ...preview.spec.query,
            sql: draft.sql,
            target: sqlTarget,
            connections: draft.sqlConns,
            dialect: dialectFor(draft.sqlConns),
          },
        }
      : emptySpec();

  const runSql = async (specOverride?: BlockSpec) => {
    setBusy(true);
    const spec = specOverride ?? currentSqlSpec();
    try {
      const body = await request.post<QueryResult>(
        "/api/query",
        {
          target: spec.query.target,
          connections: spec.query.connections,
          sql: substituteVariables(spec.query.sql, variables, spec.query.dialect),
          dialect: spec.query.dialect,
        },
        { signal: runSqlSignal() },
      );
      setPreview(() => ({ spec, result: body }));
    } catch (e) {
      if (!isAbortError(e)) setPreview(() => ({ spec, error: e instanceof Error ? e.message : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  function onSqlFixed(fixed: BlockSpec["query"]) {
    setDraft((d) => {
      d.sql = fixed.sql;
      d.sqlConns = fixed.connections;
    });
    const base = currentSqlSpec();
    const next = { ...base, query: { ...base.query, ...fixed } };
    setPreview(() => ({ spec: next }));
    runSql(next);
  }

  function updateTitle(t: string) {
    setDraft((d) => {
      d.title = t;
    });
    setPreview((p) => {
      if (p) p.spec.title = t;
    });
  }

  async function save() {
    const spec = tab === "sql" ? currentSqlSpec() : preview?.spec;
    if (!spec) return;
    try {
      validatePanelSpec(spec);
      await onAdd(spec);
    } catch (e) {
      toast(e instanceof Error ? e.message : "Couldn't add the panel");
      return;
    }
    onClose();
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 flex flex-col p-5">
          <Tabs value={tab} onValueChange={(v) => setTab(v as "ai" | "sql")} className="flex-1 min-h-0 flex flex-col min-w-0">
            <PanelShell
              header={
                aiEnabled ? (
                  <TabsList>
                    <TabsTrigger value="ai">
                      <Sparkles className="size-3.5" /> Describe it
                    </TabsTrigger>
                    <TabsTrigger value="sql">From SQL</TabsTrigger>
                  </TabsList>
                ) : (
                  <span />
                )
              }
              title={
                <Input
                  value={preview?.spec.title ?? draft.title}
                  onChange={(e) => updateTitle(e.target.value)}
                  className="h-7 max-w-48 text-[13px] font-medium"
                />
              }
              connections={tab === "ai" ? (preview?.spec.query.connections ?? EMPTY_ARRAY) : draft.sqlConns}
              preview={
                tab === "ai" ? (
                  <PreviewBody preview={preview} emptyMessage="Generate to see your chart here." />
                ) : (
                  <PreviewBody preview={preview} emptyMessage="Run a preview to see your chart here." />
                )
              }
              composer={
                tab === "ai" ? (
                  <>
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
                      <AiSettings prefKey={settingsKey} onChange={setSettings} />
                    </div>
                    <Input
                      placeholder='e.g. "revenue by month, split by order status" or "orders per customer country" (cross-DB)'
                      value={prompt}
                      onChange={(e) => setPrompt(e.target.value)}
                      onKeyDown={(e) => e.key === "Enter" && generate()}
                    />
                  </>
                ) : (
                  <>
                    <SectionLabel>Data source</SectionLabel>
                    <div className="flex items-center justify-between gap-2 flex-wrap">
                      <ConnectionScopePicker
                        value={draft.sqlConns}
                        onChange={(sqlConns) =>
                          setDraft((d) => {
                            d.sqlConns = sqlConns;
                          })
                        }
                        autoSelectFirst
                        className="max-w-md flex-1"
                      />
                      {aiEnabled && <FixAiSettings prefKey={fixSettingsKey} onChange={setFixSettings} />}
                    </div>
                    <SqlEditor
                      placeholder={
                        sqlTarget === "federated"
                          ? "SELECT … FROM conn_a.public.t JOIN conn_b.public.u ON …"
                          : "SELECT … FROM schema.table …"
                      }
                      value={draft.sql}
                      onChange={(sql) =>
                        setDraft((d) => {
                          d.sql = sql;
                        })
                      }
                      dialect={sqlDialect}
                      minRows={5}
                      {...sqlCompletion}
                    />
                  </>
                )
              }
              actions={
                tab === "ai" ? (
                  <>
                    <AgentTrace steps={trace} dbml={dbml} running={busy} className="order-first flex-1 min-w-0 text-left" />
                    {busy ? (
                      <Button variant="secondary" onClick={generateSignal.abort}>
                        Stop
                      </Button>
                    ) : (
                      <Button disabled={!prompt.trim() || scope.length === 0} onClick={generate}>
                        Generate
                      </Button>
                    )}
                  </>
                ) : (
                  <>
                    {preview?.error && aiEnabled && (
                      <FixQueryButton
                        title={preview.spec.title}
                        query={{
                          ...preview.spec.query,
                          sql: draft.sql,
                          connections: draft.sqlConns,
                          target: sqlTarget,
                        }}
                        error={preview.error}
                        hasVariables
                        settings={fixSettings}
                        onFixed={onSqlFixed}
                        onError={(message) =>
                          setPreview((p) => {
                            if (p) p.error = message;
                          })
                        }
                      />
                    )}
                    <AsyncButton
                      disabled={!draft.sql.trim() || draft.sqlConns.length === 0}
                      onClick={() => runSql()}
                      onCancel={runSqlSignal.abort}
                      cancelLabel="Cancel query"
                    >
                      Run preview
                    </AsyncButton>
                  </>
                )
              }
              sidebar={
                <OptionsSidebar
                  preview={preview}
                  onChange={(spec) =>
                    setPreview((p) => {
                      if (p) p.spec = spec;
                    })
                  }
                />
              }
              save={
                <AsyncButton className="w-full justify-center" onClick={save}>
                  Add panel
                </AsyncButton>
              }
            />
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}
