"use client";

import { toast } from "sonner";
import { useState } from "react";
import { hashKey } from "@tanstack/react-query";
import { useState as useImmerState } from "@/hooks/immer";
import { Sparkles } from "lucide-react";
import type {
  AiChartEvent,
  BlockSpec,
  BlockView,
  ViewHint,
  DashboardVariable,
  PanelDraft,
  QueryLanguage,
  QueryRequest,
  QueryResult,
  QuerySpec,
  QueryTarget,
  SQLDialect,
} from "@/lib/types";
import { resolveQueryTarget } from "@/lib/query-target";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { useConnectionsByName } from "@/components/connections/hooks";
import { QueryComposer, languageOf, useQueryTarget } from "@/components/query-editor";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { DialogRoot as Dialog, DialogContent } from "@/components/dialog";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceStepFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useLLMScopePrefs } from "@/components/ai/hooks";
import { request } from "@/lib/request";
import { isAbortError } from "@/lib/errors";
import { useSignal } from "@/hooks/signal";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY } from "@/lib/ai/scope-pref-key";
import { config } from "@/config/client";
import {
  PanelViewSection,
  SpecControls,
  defaultFlowView,
  defaultHTMLView,
  defaultPivotView,
  groupableColumns,
  viewTypeLabel,
} from "@/components/charts/spec-controls";
import { suggestCharts } from "@/lib/charts/suggest";
import { ResultGrid as PreviewResultGrid } from "@/components/charts/result-grid";
import { SectionLabel } from "@/components/charts/panel-editor-sections";
import { PanelShell } from "@/components/charts/panel-shell";
import { SqlCode } from "@/components/ui/sql-editor";
import { EMPTY_ARRAY } from "@/lib/empty";
import { validatePanelSpec } from "./validate-panel-spec";

interface BlockPreview {
  spec: BlockSpec;
  connections: string[];
  result?: QueryResult;
  error?: string;
  hint?: string | undefined;
}

interface ChosenView {
  view: BlockView;
  hint?: string | undefined;
}

function viewMatches(viewType: ViewHint, view: BlockView): boolean {
  return view.kind === "chart" ? view.chartType === viewType : view.kind === viewType;
}

function mismatchHint(viewType: ViewHint, view: BlockView): string | undefined {
  if (viewMatches(viewType, view)) return undefined;
  return `This result doesn't fit a ${viewTypeLabel(viewType).toLowerCase()} view, so it's shown as ${viewTypeLabel(view.kind === "chart" ? view.chartType : view.kind).toLowerCase()}.`;
}

function viewFor(viewType: ViewHint, result: QueryResult): ChosenView {
  const table: BlockView = { kind: "table" };
  if (viewType === "table") return { view: table };
  if (viewType === "gallery") return { view: { kind: "gallery", fields: [] } };
  if (viewType === "record") return { view: { kind: "record" } };
  if (viewType === "document") return { view: { kind: "document" } };
  if (viewType === "kanban") {
    const [groupBy] = groupableColumns(result);
    const view: BlockView = groupBy ? { kind: "kanban", groupBy } : table;
    return { view, hint: mismatchHint(viewType, view) };
  }
  if (viewType === "pivot") {
    const view: BlockView = defaultPivotView(result) ?? table;
    return { view, hint: mismatchHint(viewType, view) };
  }
  if (viewType === "flow") {
    const view: BlockView = defaultFlowView(result) ?? table;
    return { view, hint: mismatchHint(viewType, view) };
  }
  if (viewType === "html") {
    const view: BlockView = defaultHTMLView(result) ?? table;
    return { view, hint: mismatchHint(viewType, view) };
  }
  const charts = suggestCharts(result).flatMap((s) => (s.view.kind === "chart" ? [s.view] : []));
  const fields = charts.find((c) => c.chartType === viewType) ?? charts[0];
  const view: BlockView = fields ? { ...fields, chartType: viewType } : table;
  return { view, hint: mismatchHint(viewType, view) };
}

interface Draft {
  sql: string;
  sqlConns: string[];
  language: QueryLanguage;
  title: string;
}

interface PreviewBodyProps {
  preview: BlockPreview | null;
  emptyMessage: string;
}

function PreviewBody({ preview, emptyMessage }: PreviewBodyProps) {
  if (preview?.error) {
    return (
      <div className="rounded-md border border-destructive/40 px-3 py-2.5 text-[13px] overflow-y-auto text-destructive">
        {preview.error}
        {preview.spec.query.sql && <SqlCode sql={preview.spec.query.sql} className="mt-2 text-[12px]" />}
      </div>
    );
  }
  if (preview?.result) {
    return (
      <div className="flex-1 min-h-0 flex flex-col">
        {preview.hint && <div className="mb-2 shrink-0 text-[12px] text-muted-foreground">{preview.hint}</div>}
        <div className="flex-1 min-h-0 min-w-0">
          <BlockRenderer spec={preview.spec} connections={preview.connections} result={preview.result} height="100%" />
        </div>
        <details className="mt-2 shrink-0">
          <summary className="text-[12px] cursor-pointer text-muted-foreground-faint">SQL & data</summary>
          <div className="max-h-40 overflow-y-auto mt-1 space-y-2">
            <SqlCode sql={preview.spec.query.sql} className="text-[12px]" />
            <PreviewResultGrid result={preview.result} maxRows={20} />
          </div>
        </details>
      </div>
    );
  }
  return <div className="flex-1 flex items-center justify-center text-[13px] text-muted-foreground">{emptyMessage}</div>;
}

interface OptionsSidebarProps {
  preview: BlockPreview | null;
  viewType: ViewHint | undefined;
  onViewTypeChange(viewType: ViewHint | undefined): void;
  onChange(spec: BlockSpec): void;
}

function OptionsSidebar({ preview, viewType, onViewTypeChange, onChange }: OptionsSidebarProps) {
  if (preview?.result) return <SpecControls spec={preview.spec} result={preview.result} onChange={onChange} />;
  return (
    <PanelViewSection
      value={viewType}
      onChange={onViewTypeChange}
      clearable
      footer={<p className="text-[12px] text-muted-foreground-faint">Field options appear once a preview has run.</p>}
    />
  );
}

interface AddPanelModalProps {
  variables: DashboardVariable[];
  onAdd(draft: PanelDraft): Promise<void> | void;
  onClose(): void;
}

export function AddPanelModal({ variables, onAdd, onClose }: AddPanelModalProps) {
  const aiEnabled = config.features.ai;
  const [tab, setTab] = useState<"ai" | "sql">(aiEnabled ? "ai" : "sql");
  const [prompt, setPrompt] = useState("");
  const [scope, setScope, scopeLoading] = usePref<string[]>(SCOPE_PREF_KEY, EMPTY_ARRAY);
  const [draft, setDraft] = useImmerState<Draft>({ sql: "", sqlConns: [], language: "mongo", title: "New panel" });
  const [busy, setBusy] = useState(false);
  const [viewType, setViewType] = useState<ViewHint>();
  const [preview, setPreview] = useImmerState<BlockPreview | null>(null);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [dbml, setDBML] = useState<string[]>([]);
  const generateSignal = useSignal();

  const knownConnectionNames = [...new Set([...draft.sqlConns, ...scope])];
  const sqlConnectionsByName = useConnectionsByName(knownConnectionNames);
  const targetFor = (conns: string[]): QueryTarget => resolveQueryTarget(conns, sqlConnectionsByName).target;
  const sqlQuery = useQueryTarget(draft.sqlConns, draft.language);

  const { singleConnection, singleConnectionInfo, schemaScope, setSchemaScope } = useLLMScopePrefs(scope);
  const singleConnectionEngine = singleConnectionInfo?.engine;

  const settingsKey = hashKey(["llm", "settings", scope.toSorted(), schemaScope.toSorted()]);
  const [settings, setSettings] = useState<AiSettingsValue>();
  const fixSettingsKey = hashKey(["llm", "fix-settings", draft.sqlConns.toSorted()]);

  const dialectFor = (conns: string[]): SQLDialect => resolveQueryTarget(conns, sqlConnectionsByName).dialect;

  const generate = async () => {
    if (scope.length === 0) return;
    setBusy(true);
    setPreview(() => null);
    setTrace(INITIAL_TRACE);
    setDBML([]);
    let planned: BlockPreview | null = null;
    try {
      for await (const event of request.sse.post<AiChartEvent>(
        "/api/ai/chart",
        {
          prompt,
          connections: scope,
          variables: variables.length ? variables : undefined,
          ...settings,
          schemas: schemaScope.length ? schemaScope : undefined,
          viewType,
        },
        { signal: generateSignal() },
      )) {
        if (event.type === "dbml") {
          setDBML((d) => [...d, event.dbml]);
          continue;
        }
        const step = traceStepFor(event);
        if (step) {
          const { dbml: stepDBML } = step;
          if (stepDBML) setDBML((d) => [...d, stepDBML]);
          setTrace((t) => appendTraceStep(t, step));
        } else if (event.type === "plan") {
          const { title, connections, spec } = event.plan;
          const next: BlockPreview = { spec, connections };
          if (viewType) next.hint = mismatchHint(viewType, spec.view);
          planned = next;
          setPreview(() => next);
          setDraft((d) => {
            d.sql = spec.query.sql;
            d.sqlConns = connections;
            d.language = languageOf(spec.query.dialect);
            d.title = title;
          });
        } else if (event.type === "result") {
          setPreview(() => ({ ...(planned ?? emptyPreview()), result: event.result }));
        } else if (event.type === "error") {
          setPreview(() => ({ ...(planned ?? emptyPreview()), error: event.message }));
        }
      }
    } catch (e) {
      setPreview(() => ({ ...(planned ?? emptyPreview()), error: isAbortError(e) ? "Stopped." : String(e) }));
    } finally {
      setBusy(false);
    }
  };

  const sqlDraftQuery = (): QuerySpec => ({
    target: sqlQuery.target,
    sql: draft.sql,
    dialect: sqlQuery.dialect,
  });

  const emptyPreview = (): BlockPreview =>
    draft.sqlConns.length
      ? { spec: { view: { kind: "table" }, query: sqlDraftQuery() }, connections: draft.sqlConns }
      : {
          spec: { view: { kind: "table" }, query: { target: targetFor(scope), sql: draft.sql, dialect: dialectFor(scope) } },
          connections: scope,
        };

  const currentSqlPreview = (): BlockPreview =>
    preview && tab === "sql" ? { spec: { ...preview.spec, query: sqlDraftQuery() }, connections: draft.sqlConns } : emptyPreview();

  function ranPreview({ connections, target, sql, dialect }: QueryRequest): BlockPreview {
    return { spec: { ...currentSqlPreview().spec, query: { target, sql, dialect } }, connections };
  }

  function onQueryResult(result: QueryResult, query: QueryRequest) {
    const next: BlockPreview = { ...ranPreview(query), result };
    if (!preview && viewType) {
      const { view, hint } = viewFor(viewType, result);
      next.spec = { ...next.spec, view };
      if (hint) next.hint = hint;
    }
    setPreview(() => next);
  }

  function onQueryError(error: string, query: QueryRequest) {
    setPreview(() => ({ ...ranPreview(query), error }));
  }

  function updateTitle(t: string) {
    setDraft((d) => {
      d.title = t;
    });
  }

  async function save() {
    const current = tab === "sql" ? currentSqlPreview() : preview;
    if (!current) return;
    try {
      validatePanelSpec(current.spec);
      await onAdd({ title: draft.title, connections: current.connections, spec: current.spec });
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't add the panel");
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
                    <TabsTrigger value="sql">Write a query</TabsTrigger>
                  </TabsList>
                ) : (
                  <span />
                )
              }
              title={
                <Input value={draft.title} onChange={(e) => updateTitle(e.target.value)} className="h-7 w-full text-[13px] font-medium" />
              }
              connections={tab === "ai" ? (preview?.connections ?? EMPTY_ARRAY) : draft.sqlConns}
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
                        <ConnectionsPicker value={scope} onChange={setScope} autoSelectFirst={!scopeLoading} />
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
                    <QueryComposer
                      connections={draft.sqlConns}
                      onConnectionsChange={(sqlConns) =>
                        setDraft((d) => {
                          d.sqlConns = sqlConns;
                        })
                      }
                      language={draft.language}
                      onLanguageChange={(language) =>
                        setDraft((d) => {
                          d.language = language;
                        })
                      }
                      value={draft.sql}
                      onChange={(sql) =>
                        setDraft((d) => {
                          d.sql = sql;
                        })
                      }
                      onResult={onQueryResult}
                      onError={onQueryError}
                      aiSettingsKey={fixSettingsKey}
                      title={draft.title}
                      variables={variables}
                      runLabel="Run preview"
                    />
                  </>
                )
              }
              actions={
                tab === "ai" && (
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
                )
              }
              sidebar={
                <OptionsSidebar
                  preview={preview}
                  viewType={viewType}
                  onViewTypeChange={setViewType}
                  onChange={(spec) =>
                    setPreview((p) => {
                      if (p) p.spec = spec;
                    })
                  }
                />
              }
              save={
                <AsyncButton className="w-full justify-center" disabled={tab === "sql" && !sqlQuery.ready} onClick={save}>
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
