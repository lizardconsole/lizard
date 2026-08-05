"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { streamAiEvents, isAbortError } from "@/components/ai/ai-stream";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout, type GridLayoutProps } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import Link from "next/link";
import { Settings2, GripVertical, Pin, Copy, Download, Edit, MoreVertical, Pencil, Plus } from "lucide-react";
import type { BlockSpec, Dashboard, DashboardVariable, Panel, QueryResult, SqlDialect } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { type EchartsExportHandle } from "@/components/charts/chart-renderer";
import { SpecControls } from "@/components/charts/spec-controls";
import { ResultGrid } from "@/app/explore/ai/result-grid";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
// Async variant: owns its pending state and toasts a failed write. Aliased
// because this file's plain Buttons outnumber it.
import { Button as AsyncButton } from "@/components/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { TagsInput } from "@/components/ui/tags-input";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { SqlEditor, SqlCode } from "@/components/ui/sql-editor";
import { DataSelect } from "@/components/ui/data-select";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Skeleton } from "@/components/ui/skeleton";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useAiEnabled } from "@/components/use-ai-enabled";
import { ConnectionScopeCombobox } from "@/components/connections/connections-combobox";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubTrigger,
  DropdownMenuSubContent,
} from "@/components/ui/dropdown-menu";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { useCatalog } from "@/components/browse/use-catalog";
import { useDashboards } from "@/components/charts/use-dashboards";
import {
  substituteVariables,
  applySearchParamsToVariables,
  withVariablesInSearchParams,
  applySearchParamsToDatetime,
  withDatetimeInSearchParams,
  defaultDatetimeVariable,
  referencesVariable,
  DATETIME_VARIABLE_NAME,
} from "@/lib/dashboard-variables";
import { resultToCsv, downloadBlob } from "@/lib/csv";

const SQL_TARGET_OPTIONS: { value: "single" | "federated"; label: string }[] = [
  { value: "single", label: "single" },
  { value: "federated", label: "federated" },
];

const UNDO_DELAY_MS = 5000;
// Module-level, not component state — a setTimeout survives unmount, but if
// the id→timeout mapping lived in useState/useRef, navigating away before
// the undo window closes would lose the ability to know the delete is still
// pending (see the same pattern in app/dashboards/page.tsx for dashboards).
const pendingPanelDeletes = new Map<string, ReturnType<typeof setTimeout>>();

// A generated block plus whatever running it produced. The plan arrives before
// the result, and an error after a plan still leaves a spec worth showing, so
// all three states coexist.
interface BlockPreview {
  spec: BlockSpec;
  result?: QueryResult;
  error?: string;
}

function PanelCard({
  panel,
  refreshSeconds,
  variables,
  editable,
  solo,
  dashboardName,
  otherDashboards,
  onDelete,
  onEdit,
  onDuplicate,
  onCopyTo,
  onCrossFilter,
  onTimeRangeSelect,
}: {
  panel: Panel;
  refreshSeconds: number | null;
  // Current values of the dashboard's variables — substituted into spec.sql
  // (${name} tokens) before every fetch, and part of the query key so
  // changing one refetches only the panels whose SQL actually uses it... in
  // practice all panels share one key shape, so all refetch, but only the
  // ones referencing the token see different SQL.
  variables: DashboardVariable[];
  // Dashboard edit mode: the drag handle and the panel menu (edit / duplicate
  // / delete) only exist while editing — view mode is a clean read surface.
  editable: boolean;
  // This panel is the whole page (options.layout === "solo"). There's no grid
  // to drag within, and the page heading already names it — so the handle goes,
  // and the card title goes too unless it says something the heading doesn't.
  solo?: boolean;
  // The page heading, to compare the card title against.
  dashboardName?: string;
  otherDashboards: Dashboard[];
  onDelete: () => void;
  onEdit: () => void;
  onDuplicate: () => void;
  onCopyTo: (dashboardId: string, dashboardName: string) => void;
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect: (from: string, to: string) => void;
}) {
  const qc = useQueryClient();
  const { spec } = panel;
  const chartRef = useRef<EchartsExportHandle | null>(null);
  const { data, error, isLoading } = useQuery<QueryResult>({
    queryKey: ["panel", panel.id, spec.query.sql, spec.query.connections, spec.cacheSeconds, variables],
    queryFn: async () => {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: spec.query.target,
          connections: spec.query.connections,
          sql: substituteVariables(spec.query.sql, variables),
          dialect: spec.query.dialect,
          cacheSeconds: spec.cacheSeconds ?? undefined,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "query failed");
      return body;
    },
    staleTime: 30_000,
    refetchInterval: refreshSeconds ? refreshSeconds * 1000 : false,
  });

  // PNG export only makes sense for the ECharts-backed views — a table view
  // and a stat render as markup, not an echarts instance.
  const canExportImage = spec.view.kind === "chart" && spec.view.chartType !== "stat";
  const exportCsv = () => {
    if (!data) return;
    downloadBlob(resultToCsv(data), "text/csv;charset=utf-8", `${spec.title || "panel"}.csv`);
  };
  const exportPng = () => {
    if (!chartRef.current) return;
    const url = chartRef.current.getDataURL({ pixelRatio: 2 });
    const a = document.createElement("a");
    a.href = url;
    a.download = `${spec.title || "panel"}.png`;
    a.click();
  };

  return (
    <div className="panel p-3 flex flex-col min-w-0 h-full w-full overflow-hidden">
      <div className="flex items-center gap-1.5 mb-2">
        {/* GridLayout's dragConfig.handle targets this class — whole-card drag
            would fight ECharts' pointer handling and the scrollable grid. No
            handle on a solo page: there is no grid to move within. */}
        {editable && !solo && (
          <span
            className="drag-handle shrink-0 cursor-grab active:cursor-grabbing"
            style={{ color: "var(--muted-foreground-faint)", touchAction: "none" }}
            aria-label="Drag to move panel"
          >
            <GripVertical className="size-3.5" />
          </span>
        )}
        {/* Saving from Explore names the panel after the page, so a solo page
            would print the same string twice. Kept when they differ — then it
            says something the heading doesn't. */}
        {!(solo && spec.title.trim() === (dashboardName ?? "").trim()) && (
          <span className="text-[13px] font-medium truncate">{spec.title}</span>
        )}
        {spec.query.connections.map((c) => (
          <span key={c} className="tag" style={{ fontSize: 10 }}>
            {c}
          </span>
        ))}
        <span className="flex-1" />
        {/* Export stays available in view mode too — it's a read action, not
            an edit one. */}
        <DropdownMenu>
          <DropdownMenuTrigger
            render={<Button variant="secondary" size="sm" aria-label="Export panel" title="Export" />}
          >
            <Download className="size-3.5" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem disabled={!data} onClick={exportCsv}>
              ⤓ Export CSV
            </DropdownMenuItem>
            {canExportImage && (
              <DropdownMenuItem disabled={!data} onClick={exportPng}>
                ⤓ Export image
              </DropdownMenuItem>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
        {editable && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="secondary" size="sm" aria-label="Panel options" />}>
              <MoreVertical className="size-3.5" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              <DropdownMenuItem onClick={onEdit}>
                <Pencil className="size-3.5" /> Edit panel
              </DropdownMenuItem>
              <DropdownMenuItem onClick={onDuplicate}>⧉ Duplicate</DropdownMenuItem>
              <DropdownMenuSub>
                <DropdownMenuSubTrigger>⧉ Copy to dashboard</DropdownMenuSubTrigger>
                <DropdownMenuSubContent>
                  {otherDashboards.length === 0 && <DropdownMenuItem disabled>No other dashboards</DropdownMenuItem>}
                  {otherDashboards.map((d) => (
                    <DropdownMenuItem key={d.id} onClick={() => onCopyTo(d.id, d.name)}>
                      {d.name}
                    </DropdownMenuItem>
                  ))}
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuItem onClick={() => qc.invalidateQueries({ queryKey: ["panel", panel.id] })}>
                ↻ Refresh data
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem variant="destructive" className="justify-center" onClick={onDelete}>
                Delete panel
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        )}
      </div>
      <div className="flex-1 min-h-0 min-w-0 overflow-hidden">
        {isLoading && <Skeleton className="h-full w-full" />}
        {error && (
          <p className="text-[12.5px] px-1" style={{ color: "var(--destructive)" }}>
            {(error as Error).message}
          </p>
        )}
        {/* Real pixel height of an h-row grid item is h*rowHeight + (h-1)*margin
            (40/12, see gridConfig) — minus card padding + header ≈ 76px. The
            old h*40-60 under-sized content more the taller the panel got. */}
        {data && (
          <BlockRenderer
            spec={spec}
            result={data}
            height={panel.h * 52 - 76}
            onCrossFilter={onCrossFilter}
            onTimeRangeSelect={onTimeRangeSelect}
            onReady={(inst) => {
              chartRef.current = inst;
            }}
          />
        )}
      </div>
    </div>
  );
}

function AddPanelModal({
  dashboardId,
  variables,
  onClose,
}: {
  dashboardId: string;
  variables: DashboardVariable[];
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const aiEnabled = useAiEnabled();
  const [tab, setTab] = useState<"ai" | "sql">(aiEnabled ? "ai" : "sql");
  const [autoDetectRelations, setAutoDetectRelations] = useState(false);
  const [prompt, setPrompt] = useState("");
  const [scope, setScope] = useState<string[]>([]);
  const [sql, setSql] = useState("");
  const [sqlTarget, setSqlTarget] = useState<"single" | "federated">("single");
  const [sqlConns, setSqlConns] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<BlockPreview | null>(null);
  // The planning agent's live progress, same stream and same renderer as Ask AI
  // (see components/ai/agent-trace.tsx). Generating a chart runs the identical
  // tool loop, which can spend a minute exploring the schema — this used to be
  // a bare "Generating…" button label for the whole of it.
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const generateAbort = useRef<AbortController | null>(null);

  const { data: catalog } = useCatalog();
  const catalogConnections = catalog?.connections.filter((c) => !c.error) ?? [];
  const connections = catalogConnections.map((c) => c.connectionName);
  // Raw SQL only makes sense against connections with a SQL dialect — mongo
  // has none, so it's excluded here (the AI tab above keeps the full list;
  // that endpoint resolves its own dialect server-side).
  const sqlConnections = catalogConnections
    .filter((c) => c.engine === "postgres" || c.engine === "mysql")
    .map((c) => c.connectionName);

  // A scope is required, so start on the first connection rather than on
  // nothing — done once, so a later deliberate change isn't clobbered.
  const firstConnection = connections[0];
  const defaultedScope = useRef(false);
  useEffect(() => {
    if (!defaultedScope.current && firstConnection) {
      defaultedScope.current = true;
      setScope([firstConnection]);
    }
  }, [firstConnection]);

  const dialectFor = (target: "single" | "federated", conns: string[]): SqlDialect => {
    if (target === "federated") return "duckdb";
    const conn = catalogConnections.find((c) => c.connectionName === conns[0]);
    return conn?.engine === "mysql" ? "mysql" : "postgres";
  };

  const generate = async () => {
    if (scope.length === 0) return; // a scope is required — see getCatalog
    const controller = new AbortController();
    generateAbort.current = controller;
    setBusy(true);
    setPreview(null);
    setTrace(INITIAL_TRACE);
    // Built up across events: the plan arrives before the result, and an error
    // after a plan still leaves a spec worth showing (the SQL is editable in
    // the panel editor).
    let spec: BlockSpec | null = null;
    try {
      for await (const event of streamAiEvents<BlockSpec>(
        "/api/ai/chart",
        {
          prompt,
          connections: scope,
          variables: variables.length ? variables : undefined,
          autoDetectRelations,
        },
        controller.signal,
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
            sql,
            target: sqlTarget,
            connections: sqlConns,
            dialect: dialectFor(sqlTarget, sqlConns),
          }
        : emptySpec();
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: spec.query.target,
          connections: spec.query.connections,
          sql: substituteVariables(spec.query.sql, variables),
          dialect: spec.query.dialect,
        }),
      });
      const body = await res.json();
      if (!res.ok) setPreview({ spec, error: body.error });
      else setPreview({ spec, result: body });
    } finally {
      setBusy(false);
    }
  };

  const save = async () => {
    if (!preview?.spec) return;
    await fetch(`/api/dashboards/${dashboardId}/panels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec: preview.spec }),
    });
    qc.invalidateQueries({ queryKey: ["dashboard", dashboardId] });
    onClose();
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* Full screen: building a panel means a prompt or a SQL editor, a
          result preview, and the field rail, and at card size they shared one
          scrollbar — the rail scrolled out of reach while you edited the query
          it configures. The body below owns its own scrolling. */}
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 overflow-y-auto scrollbar-thin p-5">
          <Tabs value={tab} onValueChange={(v) => setTab(v as "ai" | "sql")} className="mb-4 pr-8 min-w-0">
            {aiEnabled && (
              <TabsList className="mb-4">
                <TabsTrigger value="ai">✦ Describe it</TabsTrigger>
                <TabsTrigger value="sql">From SQL</TabsTrigger>
              </TabsList>
            )}

            <TabsContent value="ai">
              <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
                <div className="min-w-64 flex-1">
                  <ConnectionScopeCombobox value={scope} onChange={setScope} />
                </div>
                <label className="flex items-center gap-2 text-[12px] select-none cursor-pointer text-muted-foreground">
                  <Switch checked={autoDetectRelations} onCheckedChange={setAutoDetectRelations} />
                  Guess relations
                </label>
              </div>
              <div className="flex gap-2">
                <Input
                  placeholder='e.g. "revenue by month, split by order status" or "orders per customer country" (cross-DB)'
                  value={prompt}
                  onChange={(e) => setPrompt(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && generate()}
                />
                {busy ? (
                  <Button variant="secondary" onClick={() => generateAbort.current?.abort()}>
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
                    <div className="flex gap-5 items-start">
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
                                <ResultGrid result={preview.result} maxRows={20} />
                              </details>
                            </div>
                          </div>
                        )}
                      </div>

                      <div className="w-72 shrink-0 space-y-3 sticky top-0">
                        {preview.result && (
                          <SpecControls
                            spec={preview.spec}
                            result={preview.result}
                            onChange={(spec) => setPreview((p) => (p ? { ...p, spec } : p))}
                          />
                        )}
                        <Button className="w-full justify-center" disabled={!preview.result} onClick={save}>
                          Add panel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </TabsContent>

            <TabsContent value="sql" className="min-w-0 space-y-4">
              <div className="space-y-2">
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

              <div className="flex gap-5 items-start">
                <div className="flex-1 min-w-0 space-y-4">
                  <div className="space-y-2">
                    <div
                      className="text-[11px] font-semibold tracking-wide uppercase"
                      style={{ color: "var(--muted-foreground-faint)" }}
                    >
                      Preview
                    </div>
                    <div className="panel p-3 min-w-0" style={{ background: "var(--background)" }}>
                      {preview?.error ? (
                        <div
                          className="rounded-md border px-3 py-2.5 text-[13px]"
                          style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                        >
                          {preview.error}
                          {preview.spec.query.sql && (
                            <SqlCode sql={preview.spec.query.sql} className="mt-2 text-[12px]" />
                          )}
                        </div>
                      ) : preview?.result ? (
                        <>
                          <div className="text-[13px] font-medium mb-2">{preview.spec.title}</div>
                          <BlockRenderer spec={preview.spec} result={preview.result} height={280} />
                          <details className="mt-2">
                            <summary
                              className="text-[12px] cursor-pointer"
                              style={{ color: "var(--muted-foreground-faint)" }}
                            >
                              SQL & data
                            </summary>
                            <SqlCode sql={preview.spec.query.sql} className="mt-1 text-[12px]" />
                            <ResultGrid result={preview.result} maxRows={20} />
                          </details>
                        </>
                      ) : (
                        <div className="text-[13px] text-center py-10" style={{ color: "var(--muted-foreground)" }}>
                          Run a preview to see your chart here.
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <SqlEditor
                      placeholder={
                        sqlTarget === "federated"
                          ? "SELECT … FROM conn_a.public.t JOIN conn_b.public.u ON …"
                          : "SELECT … FROM schema.table …"
                      }
                      value={sql}
                      onChange={setSql}
                    />
                    <Button disabled={busy || !sql.trim() || sqlConns.length === 0} onClick={runSql}>
                      {busy ? "Running…" : "Run preview"}
                    </Button>
                  </div>
                </div>

                <div className="w-72 shrink-0 space-y-3 sticky top-0">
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
                  <Button className="w-full justify-center" disabled={!preview?.result} onClick={save}>
                    Add panel
                  </Button>
                </div>
              </div>
            </TabsContent>
          </Tabs>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function EditPanelModal({
  panel,
  variables,
  onClose,
  onSaved,
}: {
  panel: Panel;
  variables: DashboardVariable[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [spec, setSpec] = useState<BlockSpec>(panel.spec);
  const [sql, setSql] = useState(panel.spec.query.sql);
  const [result, setResult] = useState<QueryResult | null>(null);
  const [queryError, setQueryError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [saving, setSaving] = useState(false);

  const run = async (s: BlockSpec) => {
    setBusy(true);
    setQueryError(null);
    try {
      const res = await fetch("/api/query", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: s.query.target,
          connections: s.query.connections,
          sql: substituteVariables(s.query.sql, variables),
          dialect: s.query.dialect,
        }),
      });
      const body = await res.json();
      if (!res.ok) setQueryError(body.error ?? "query failed");
      else setResult(body);
    } finally {
      setBusy(false);
    }
  };

  // Populate the preview with the panel's current data on open, so the spec
  // controls are immediately usable without a manual "Run preview" first.
  useEffect(() => {
    run(panel.spec);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // The preview fills whatever the bottom bar and the rail leave it, so the
  // rendered panel grows with the window instead of sitting at a fixed height.
  const previewRef = useRef<HTMLDivElement | null>(null);
  const [previewHeight, setPreviewHeight] = useState(320);
  useEffect(() => {
    const el = previewRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      // Minus the title line and padding above the rendered block.
      setPreviewHeight(Math.max(220, el.clientHeight - 48));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const sqlDirty = sql !== spec.query.sql;
  const runEdited = () => {
    const next = { ...spec, query: { ...spec.query, sql } };
    setSpec(next);
    run(next);
  };

  const save = async () => {
    setSaving(true);
    try {
      await fetch(`/api/panels/${panel.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ spec: { ...spec, sql } }),
      });
      onSaved();
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      {/* Full screen for the same reason as AddPanelModal — see there. */}
      {/* Preview over the query it came from, in one column: what you're
          judging is the rendered panel, and it was competing for height with an
          editor that only needs a few lines at a time. The field rail keeps its
          own full-height column beside both — the SQL belongs under the preview
          it produces, not under the rail. */}
      <DialogContent showCloseButton fullScreen>
        <div className="min-h-0 flex-1 flex flex-col p-5 gap-4">
          <div className="text-[14px] font-semibold pr-8">Edit panel</div>

          <div className="flex-1 min-h-0 flex gap-5 min-w-0">
            <div className="flex-1 min-w-0 min-h-0 flex flex-col gap-3">
              <div
                ref={previewRef}
                className="flex-1 min-h-0 panel p-3 overflow-auto"
                style={{ background: "var(--background)" }}
              >
                <div className="text-[13px] font-medium mb-2">{spec.title}</div>
                {queryError ? (
                  <div
                    className="rounded-md border px-4 py-3 text-[13px]"
                    style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
                  >
                    {queryError}
                  </div>
                ) : result ? (
                  <BlockRenderer spec={spec} result={result} height={previewHeight} />
                ) : (
                  <Skeleton className="h-72 w-full" />
                )}
              </div>

              <div className="shrink-0 space-y-2">
                <SqlEditor value={sql} onChange={setSql} minRows={5} />
                <div className="flex items-center gap-2">
                  <Button variant="secondary" disabled={busy || !sql.trim()} onClick={runEdited}>
                    {busy ? "Running…" : "Run preview"}
                  </Button>
                  {sqlDirty && (
                    <span className="text-[12px]" style={{ color: "var(--warning)" }}>
                      SQL changed — run preview before saving
                    </span>
                  )}
                </div>
              </div>
            </div>

            {/* Only the field list scrolls — Save stays pinned at the bottom of
                the rail. It used to scroll away with the fields, so a long
                field list hid the one control that ends the task. */}
            <div className="w-72 shrink-0 min-h-0 flex flex-col gap-3">
              <div className="flex-1 min-h-0 overflow-y-auto scrollbar-thin">
                {result ? (
                  <SpecControls spec={spec} result={result} onChange={setSpec} />
                ) : (
                  <Skeleton className="h-24 w-full" />
                )}
              </div>
              {/* sqlDirty gate: saving un-previewed SQL could persist a spec whose
                x/y fields no longer exist in the new query's columns. */}
              <Button className="w-full justify-center shrink-0" disabled={saving || busy || sqlDirty} onClick={save}>
                {saving ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

interface DuplicateDialogProps {
  source: Dashboard;
  onClose: () => void;
  onDuplicated: (id: string) => void;
}

// A copy exists to become something slightly different, so it asks what
// before creating it — rather than minting "X (copy)", shared exactly like the
// original, and leaving you to fix both afterwards.
function DuplicateDialog({ source, onClose, onDuplicated }: DuplicateDialogProps) {
  const [name, setName] = useState(`${source.name} (copy)`);
  const [tags, setTags] = useState<string[]>(source.tags);
  const [shared, setShared] = useState(source.shared);
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: async () => (await fetch("/api/dashboards/tags")).json(),
  });

  const duplicate = async () => {
    const res = await fetch(`/api/dashboards/${source.id}/duplicate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name.trim() || undefined, tags, shared }),
    });
    const body = await res.json();
    if (!res.ok) throw new Error(body.error ?? "Couldn't copy this dashboard");
    onDuplicated(body.id);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton className="sm:max-w-md">
        <div className="p-5 space-y-4">
          <div>
            <div className="text-[13px] font-semibold">Duplicate dashboard</div>
            <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              Copies every panel and variable. The copy belongs to you.
            </p>
          </div>

          <div>
            <label className="label">Name</label>
            <Input value={name} onChange={(e) => setName(e.target.value)} autoFocus />
          </div>

          <div>
            <label className="label">Tags</label>
            <TagsInput value={tags} onChange={setTags} suggestions={allTags ?? []} />
          </div>

          <label className="flex items-center gap-2 text-[13px] cursor-pointer">
            <Switch checked={shared} onCheckedChange={setShared} />
            <span style={{ color: "var(--muted-foreground)" }}>Shared with everyone</span>
          </label>

          <div className="flex gap-2">
            <AsyncButton onClick={duplicate} disabled={!name.trim()}>
              Duplicate
            </AsyncButton>
            <Button variant="secondary" onClick={onClose}>
              Cancel
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export default function DashboardPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [editing, setEditing] = useState<Panel | null>(null);
  const [duplicating, setDuplicating] = useState(false);
  // Grafana-style edit mode: viewing is the default, clean surface — panel
  // menus, drag/resize, and add-panel only exist while editing. Renaming and
  // other dashboard-level config live on the dedicated settings page, not
  // here. Driven entirely by ?edit=1 (not local state) so it's shareable and
  // survives a refresh — the list page's create flow already links straight
  // into it, and toggling "Edit" just updates the query string.
  const searchParams = useSearchParams();
  const editMode = searchParams.get("edit") === "1";
  const setEditMode = (next: boolean) => {
    const params = new URLSearchParams(searchParams);
    if (next) params.set("edit", "1");
    else params.delete("edit");
    router.replace(`?${params.toString()}`, { scroll: false });
  };
  // Live variable values as the user edits/cross-filters them — session
  // state, distinct from dash.variables (the saved defaults). Only
  // (re)seeded from the fetched dashboard the first time it loads for a
  // given id, not on every poll refetch, or a live pick would keep getting
  // stomped back to the saved default every refreshSeconds tick. Seeded from
  // the URL's ~-params first (so a shared/bookmarked link reproduces the
  // filter state it was copied with), falling back to the saved defaults.
  const [varValues, setVarValues] = useState<DashboardVariable[]>([]);
  // The dashboard's time range — unlike varValues, this is NOT a user-managed
  // variable (no Settings > Variables entry, nothing in Dashboard.variables).
  // Every dashboard just has one, like Grafana's built-in time picker, always
  // starting from the same fresh default and living only in the URL + this
  // session state.
  const [datetime, setDatetime] = useState(defaultDatetimeVariable());
  const varsInitializedFor = useRef<string | null>(null);

  const { data: dash, error } = useQuery<Dashboard>({
    queryKey: ["dashboard", id],
    queryFn: async () => {
      const res = await fetch(`/api/dashboards/${id}`);
      const body = await res.json();
      if (!res.ok) throw new Error(body.error);
      return body;
    },
  });

  // Whether any block's SQL actually reads the built-in range. Derived rather
  // than stored: a page that stops referencing it stops showing the control,
  // with nothing to keep in sync.
  const usesDatetimeToken = useMemo(
    () => (dash?.panels ?? []).some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME)),
    [dash?.panels],
  );

  useEffect(() => {
    if (dash && varsInitializedFor.current !== dash.id) {
      setVarValues(applySearchParamsToVariables(dash.variables, searchParams));
      setDatetime(applySearchParamsToDatetime(defaultDatetimeVariable(), searchParams));
      varsInitializedFor.current = dash.id;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dash]);

  const { data: allDashboards } = useDashboards();
  const otherDashboards = (allDashboards ?? []).filter((d) => d.id !== id);

  // Keeps the URL's ~-params in sync with the live variable values — no full
  // navigation, just the query string (scroll/panel state stays put).
  //
  // The next value is computed *outside* the state updater, and the navigation
  // happens beside setState rather than inside it. A setState updater has to
  // be pure: React may invoke it during render (and does, twice, under Strict
  // Mode), so a router.replace in there is a "cannot update Router while
  // rendering DashboardPage" warning and a navigation fired at an arbitrary
  // moment. Both of these run from event handlers, so reading current state
  // directly is safe — there's no queued-update race to defend against.
  const updateVar = (name: string, patch: Partial<DashboardVariable>) => {
    const next = varValues.map((v) => (v.name === name ? ({ ...v, ...patch } as DashboardVariable) : v));
    setVarValues(next);
    router.replace(`?${withVariablesInSearchParams(new URLSearchParams(searchParams), next)}`, { scroll: false });
  };

  // The time range gets its own plain ?from=&to= — not tied to the ~<name>
  // variable scheme, since it isn't a variable.
  const updateDatetime = (patch: Partial<DashboardVariable>) => {
    const next = { ...datetime, ...patch } as typeof datetime;
    setDatetime(next);
    router.replace(`?${withDatetimeInSearchParams(new URLSearchParams(searchParams), next)}`, { scroll: false });
  };

  // Bar/pie click on a category whose field matches a variable's name — a
  // no-op if no such variable exists (see ChartRenderer's CROSS_FILTER_TYPES
  // comment for why only categorical charts wire this).
  const crossFilter = (field: string, value: string) => {
    if (varValues.some((v) => v.name === field)) updateVar(field, { value });
  };

  // Drag-select on a temporal axis chart (line/area/scatter) — Grafana's
  // "zoom the graph to set the dashboard time range."
  const handleTimeRangeSelect = (from: string, to: string) => updateDatetime({ from, to });

  const copyPanelTo = async (p: Panel, targetId: string, targetName: string) => {
    const res = await fetch(`/api/dashboards/${targetId}/panels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec: p.spec }),
    });
    if (res.ok) {
      toast(`Copied "${p.spec.title}" to ${targetName}`);
      qc.invalidateQueries({ queryKey: ["dashboard", targetId] });
    }
  };

  const patch = async (fields: { name?: string; refreshSeconds?: number | null }) => {
    await fetch(`/api/dashboards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    qc.invalidateQueries({ queryKey: ["dashboard", id] });
    useDashboards.invalidate(qc);
  };

  const deletePanelWithUndo = (p: Panel, index: number) => {
    qc.setQueryData<Dashboard>(["dashboard", id], (old) =>
      old ? { ...old, panels: old.panels.filter((x) => x.id !== p.id) } : old,
    );
    const timeout = setTimeout(async () => {
      pendingPanelDeletes.delete(p.id);
      await fetch(`/api/panels/${p.id}`, { method: "DELETE" });
    }, UNDO_DELAY_MS);
    pendingPanelDeletes.set(p.id, timeout);
    toast(`Deleted panel "${p.spec.title}"`, {
      duration: UNDO_DELAY_MS,
      action: {
        label: "Undo",
        onClick: () => {
          const pending = pendingPanelDeletes.get(p.id);
          if (pending) clearTimeout(pending);
          pendingPanelDeletes.delete(p.id);
          // Never actually left the server — restore from cache, no refetch.
          qc.setQueryData<Dashboard>(["dashboard", id], (old) => {
            if (!old || old.panels.some((x) => x.id === p.id)) return old;
            const panels = [...old.panels];
            panels.splice(index, 0, p);
            return { ...old, panels };
          });
        },
      },
    });
  };

  const duplicatePanel = async (p: Panel) => {
    const res = await fetch(`/api/dashboards/${id}/panels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec: { ...p.spec, title: `${p.spec.title} (copy)` } }),
    });
    qc.invalidateQueries({ queryKey: ["dashboard", id] });
    if (res.ok) toast(`Duplicated "${p.spec.title}"`);
  };

  // measureBeforeMount: without it the hook reports mounted=true with a
  // hardcoded 1280px default before the first real measurement, so the grid's
  // first paint could overflow narrower windows (horizontal scroll).
  const { width, mounted, containerRef, measureWidth } = useContainerWidth({ measureBeforeMount: true });

  // The hook's own measuring effect runs on page mount, but the container div
  // only exists once the dashboard has loaded (the !dash branch returns a
  // skeleton without it) — that effect bails on the missing node and never
  // re-runs, so trigger a measurement when the div actually mounts.
  useEffect(() => {
    if (dash) measureWidth();
  }, [dash, measureWidth]);

  // Percent-based rendering: rgl computes positions in px from the measured
  // width, but emitting left/width as % of that same width makes the ratios
  // exact — panels can't overflow the container horizontally even if the
  // measurement is momentarily stale, and the view re-scales continuously
  // with the window via CSS between measurements. Vertical stays px (fixed
  // rowHeight). Drag/resize math still uses the px width, which is fine —
  // it's settled by the time anyone is interacting.
  const positionStrategy = useMemo<NonNullable<GridLayoutProps["positionStrategy"]>>(
    () => ({
      type: "absolute",
      scale: 1,
      calcStyle: (pos) => ({
        position: "absolute",
        left: width > 0 ? `${(pos.left / width) * 100}%` : pos.left,
        width: width > 0 ? `${(pos.width / width) * 100}%` : pos.width,
        top: pos.top,
        height: pos.height,
      }),
    }),
    [width],
  );

  // GridLayout calls this after every drag/resize settles (and once on mount
  // with the unchanged layout — the diff check makes that a no-op). One
  // gesture can move several panels via collision packing, so positions are
  // persisted in bulk.
  const saveLayout = (layout: Layout) => {
    if (!dash) return;
    const byId = new Map(dash.panels.map((p) => [p.id, p]));
    const changed = layout.some((l) => {
      const p = byId.get(String(l.i));
      return p && (p.x !== l.x || p.y !== l.y || p.w !== l.w || p.h !== l.h);
    });
    if (!changed) return;
    // Optimistic cache update — the layout the user just dropped IS the new
    // truth; no refetch needed.
    qc.setQueryData<Dashboard>(["dashboard", id], (old) =>
      old
        ? {
            ...old,
            panels: old.panels.map((p) => {
              const l = layout.find((x) => String(x.i) === p.id);
              return l ? { ...p, x: l.x, y: l.y, w: l.w, h: l.h } : p;
            }),
          }
        : old,
    );
    fetch(`/api/dashboards/${id}/layout`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        panels: layout.map((l) => ({ id: String(l.i), x: l.x, y: l.y, w: l.w, h: l.h })),
      }),
    });
  };

  if (error) return <div style={{ color: "var(--destructive)" }}>{(error as Error).message}</div>;
  if (!dash)
    return (
      <div className="space-y-3">
        <Skeleton className="h-7 w-48" />
        <div className="grid gap-3" style={{ gridTemplateColumns: "repeat(12, 1fr)" }}>
          {[6, 6, 12].map((w, i) => (
            <Skeleton key={i} className="h-40 rounded-lg" style={{ gridColumn: `span ${w}` }} />
          ))}
        </div>
      </div>
    );

  return (
    <div>
      <Breadcrumbs
        className="mb-4"
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: dash.name }]}
      />
      <div className="flex items-center gap-1 mb-5">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        <span className="flex-1" />
        {/* Shown only where it does something. A page is now generic — most
            are one saved result with no time dimension — so a date range
            pinned to every toolbar would be a dead control on the majority.
            Also shown while editing, so a range can be set before any SQL
            references it. */}
        {(dash.options.showDatetime || usesDatetimeToken) && (
          <VariableValueControl variable={datetime} onChange={updateDatetime} />
        )}
        <AutoRefreshSelect
          value={(dash.refreshSeconds ?? 0) * 1000}
          onChange={(ms) => patch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
        />
        <ButtonGroup>
          <Button
            size="sm"
            variant="secondary"
            aria-label={dash.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            title={dash.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            onClick={async () => {
              const next = !dash.pinned;
              qc.setQueryData<Dashboard>(["dashboard", id], (old) => (old ? { ...old, pinned: next } : old));
              await fetch(`/api/dashboards/${id}/pin`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ pinned: next }),
              });
              // the sidebar's pinned list reads the ["dashboards"] cache
              useDashboards.invalidate(qc);
            }}
          >
            <Pin className={dash.pinned ? "size-3.5 fill-current" : "size-3.5"} />
          </Button>
          {/* Name, refresh defaults, and variables all live on the dedicated
              settings page (Grafana's model) rather than as inline controls
              here — this page is purely for viewing/arranging panels. */}
          <Button
            size="sm"
            variant="secondary"
            aria-label="Dashboard settings"
            title="Dashboard settings"
            nativeButton={false}
            render={<Link href={`/dashboards/${id}/settings`} />}
          >
            <Settings2 className="size-3.5" />
          </Button>
          {editMode && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" /> Add panel
              </Button>
              {/* Duplicating is an editing action, so it lives with the other
                  ones rather than taking permanent toolbar space in view mode.
                  One click — the copy opens in edit mode, where renaming it is
                  the next thing you'd do anyway. */}
              <Button
                size="sm"
                variant="secondary"
                aria-label="Duplicate this dashboard"
                title="Duplicate this dashboard"
                onClick={() => setDuplicating(true)}
              >
                <Copy className="size-3.5" />
              </Button>
            </>
          )}
          <Button size="sm" variant={editMode ? "default" : "secondary"} onClick={() => setEditMode(!editMode)}>
            {editMode ? "Done" : <Edit />}
          </Button>
        </ButtonGroup>
      </div>

      {/* Variable controls stay visible in view mode too — they're a read/filter
          affordance, not an editing one. The time range renders in the
          header instead (see above) — it's not part of this list at all. */}
      {varValues.length > 0 && (
        <div className="flex items-center gap-3 mb-5 flex-wrap">
          {varValues.map((v) => (
            <div key={v.name} className="flex items-center gap-1.5">
              <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {v.label || v.name}
              </span>
              <VariableValueControl variable={v} onChange={(patch) => updateVar(v.name, patch)} />
            </div>
          ))}
        </div>
      )}

      {dash.panels.length === 0 ? (
        <div className="panel px-6 py-14 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Empty dashboard. Add a panel by describing a chart, pasting SQL, or hitting “Visualize” anywhere in Lizard.
        </div>
      ) : (
        (() => {
          const sortedPanels = [...dash.panels].sort((a, b) => a.y - b.y || a.x - b.x);
          const card = (p: Panel, i: number, solo = false) => (
            <ErrorBoundary>
              <PanelCard
                panel={p}
                refreshSeconds={dash.refreshSeconds}
                variables={[...varValues, datetime]}
                editable={editMode}
                solo={solo}
                dashboardName={dash.name}
                otherDashboards={otherDashboards}
                onDelete={() => deletePanelWithUndo(p, i)}
                onEdit={() => setEditing(p)}
                onDuplicate={() => duplicatePanel(p)}
                onCopyTo={(targetId, targetName) => copyPanelTo(p, targetId, targetName)}
                onCrossFilter={crossFilter}
                onTimeRangeSelect={handleTimeRangeSelect}
              />
            </ErrorBoundary>
          );
          // A solo page is a saved result, not a dashboard, and it reads better
          // without grid machinery: no drag/resize, no 12-column arithmetic,
          // just the result filling the page. Saving from Explore creates one;
          // adding a second panel promotes it back to a grid server-side, so
          // there's nothing to configure.
          //
          // Pages predate the option, so one with no `layout` and a single
          // panel is treated as solo — that's how it already rendered.
          //
          // Deliberately not gated on view mode. It used to be, which meant
          // clicking Edit swapped a full-page board for a grid-sized one and
          // shrank the very panel you came to edit.
          const layout = dash.options.layout ?? (sortedPanels.length === 1 ? "solo" : "grid");
          if (layout === "solo" && sortedPanels.length === 1) {
            // card() already wraps in an ErrorBoundary.
            return <div className="min-h-112 h-[calc(100dvh-16rem)]">{card(sortedPanels[0], 0, true)}</div>;
          }
          // Below tablet width, free-form grid placement stops making sense —
          // stack panels full-width in y/x order instead (drag disabled).
          const stacked = mounted && width < 768;
          return (
            // rgl renders resize handles even with resizeConfig.enabled=false —
            // .rgl-view hides them (globals.css) while viewing.
            <div ref={containerRef} className={editMode ? undefined : "rgl-view"}>
              {!mounted ? null : stacked ? (
                <div className="space-y-3">
                  {sortedPanels.map((p, i) => (
                    <div key={p.id} style={{ height: p.h * 40 }}>
                      {card(p, i)}
                    </div>
                  ))}
                </div>
              ) : (
                <GridLayout
                  width={width}
                  layout={sortedPanels.map((p) => ({ i: p.id, x: p.x, y: p.y, w: p.w, h: p.h, minW: 3, minH: 4 }))}
                  gridConfig={{ cols: 12, rowHeight: 40, margin: [12, 12], containerPadding: [0, 0] }}
                  dragConfig={{ enabled: editMode, handle: ".drag-handle" }}
                  resizeConfig={{ enabled: editMode }}
                  positionStrategy={positionStrategy}
                  onLayoutChange={saveLayout}
                >
                  {sortedPanels.map((p, i) => (
                    <div key={p.id}>{card(p, i)}</div>
                  ))}
                </GridLayout>
              )}
            </div>
          );
        })()
      )}

      {adding && (
        <AddPanelModal dashboardId={id} variables={[...varValues, datetime]} onClose={() => setAdding(false)} />
      )}
      {editing && (
        <EditPanelModal
          panel={editing}
          variables={[...varValues, datetime]}
          onClose={() => setEditing(null)}
          onSaved={() => qc.invalidateQueries({ queryKey: ["dashboard", id] })}
        />
      )}
      {duplicating && (
        <DuplicateDialog
          source={dash}
          onClose={() => setDuplicating(false)}
          onDuplicated={(newId) => {
            setDuplicating(false);
            useDashboards.invalidate(qc);
            router.push(`/dashboards/${newId}?edit=1`);
          }}
        />
      )}
    </div>
  );
}
