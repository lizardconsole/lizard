"use client";

import React, { useState, useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { toast } from "sonner";
import { GridLayout, useContainerWidth, type Layout, type GridLayoutProps } from "react-grid-layout";
import "react-grid-layout/css/styles.css";
import { Pin, Settings2, Plus, Copy, Edit, GripVertical, Download, MoreVertical, Pencil, Search, X } from "lucide-react";
import type { BlockSpec, Dashboard, DashboardVariable, Panel, QueryResult, SqlDialect } from "@/lib/types";
import { BlockRenderer } from "@/components/charts/block-renderer";
import { PanelCard } from "./panel-card";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { VariableValueControl } from "@/components/charts/variable-controls";
import { AutoRefreshSelect } from "@/components/ui/auto-refresh-select";
import { ErrorBoundary } from "@/components/ui/error-boundary";
import { useAiEnabled } from "@/components/use-ai-enabled";
import { useCatalog } from "@/components/browse/use-catalog";
import { ConnectionScopeCombobox } from "@/components/connections/connections-combobox";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { streamAiEvents, isAbortError } from "@/components/ai/ai-stream";
import { SpecControls } from "@/components/charts/spec-controls";
import { ResultGrid as PreviewResultGrid } from "@/app/explore/ai/result-grid";
import { DataSelect } from "@/components/ui/data-select";
import { SqlEditor, SqlCode } from "@/components/ui/sql-editor";
import { TagsInput } from "@/components/ui/tags-input";
import { useDashboards } from "@/components/charts/use-dashboards";
import { substituteVariables, selectedValues, withSelection, referencesVariable, DATETIME_VARIABLE_NAME } from "@/lib/dashboard-variables";

const SQL_TARGET_OPTIONS: { value: "single" | "federated"; label: string }[] = [
  { value: "single", label: "single" },
  { value: "federated", label: "federated" },
];

const UNDO_DELAY_MS = 5000;
const pendingPanelDeletes = new Map<string, ReturnType<typeof setTimeout>>();

interface BlockPreview {
  spec: BlockSpec;
  result?: QueryResult;
  error?: string;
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
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const generateAbort = useRef<AbortController | null>(null);

  const { data: catalog } = useCatalog();
  const catalogConnections = catalog?.connections.filter((c) => !c.error) ?? [];
  const connections = catalogConnections.map((c) => c.connectionName);
  const sqlConnections = catalogConnections
    .filter((c) => c.engine === "postgres" || c.engine === "mysql")
    .map((c) => c.connectionName);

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
    if (scope.length === 0) return;
    const controller = new AbortController();
    generateAbort.current = controller;
    setBusy(true);
    setPreview(null);
    setTrace(INITIAL_TRACE);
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
                                <PreviewResultGrid result={preview.result} maxRows={20} />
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
                            <PreviewResultGrid result={preview.result} maxRows={20} />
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

interface DuplicateDialogProps {
  source: Dashboard;
  onClose: () => void;
  onDuplicated: (id: string) => void;
}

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

interface GridDashboardViewProps {
  dash: Dashboard;
  sortedPanels: Panel[];
  variables: DashboardVariable[];
  datetime: DashboardVariable;
  updateVar: (name: string, patch: Partial<DashboardVariable>) => void;
  updateDatetime: (patch: Partial<DashboardVariable>) => void;
  onCrossFilter: (field: string, value: string) => void;
  onTimeRangeSelect: (from: string, to: string) => void;
  onTogglePin: () => void;
  onEditPanel: (panel: Panel) => void;
  onPatch: (fields: { refreshSeconds?: number | null }) => void;
  otherDashboards: Dashboard[];
}

export function GridDashboardView({
  dash,
  sortedPanels,
  variables,
  datetime,
  updateVar,
  updateDatetime,
  onCrossFilter,
  onTimeRangeSelect,
  onTogglePin,
  onEditPanel,
  onPatch,
  otherDashboards,
}: GridDashboardViewProps) {
  const qc = useQueryClient();
  const [adding, setAdding] = useState(false);
  const [duplicating, setDuplicating] = useState(false);
  const [editMode, setEditMode] = useState(false);

  const usesDatetimeToken = useMemo(
    () => sortedPanels.some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME)),
    [sortedPanels],
  );
  const hasDatetime = dash.options.showDatetime || usesDatetimeToken;

  const { width, mounted, containerRef, measureWidth } = useContainerWidth({ measureBeforeMount: true });

  useEffect(() => {
    if (dash) measureWidth();
  }, [dash, measureWidth]);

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

  const saveLayout = (layout: Layout) => {
    const byId = new Map(dash.panels.map((p) => [p.id, p]));
    const changed = layout.some((l) => {
      const p = byId.get(String(l.i));
      return p && (p.x !== l.x || p.y !== l.y || p.w !== l.w || p.h !== l.h);
    });
    if (!changed) return;

    qc.setQueryData<Dashboard>(["dashboard", dash.id], (old) =>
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

    fetch(`/api/dashboards/${dash.id}/layout`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        panels: layout.map((l) => ({ id: String(l.i), x: l.x, y: l.y, w: l.w, h: l.h })),
      }),
    });
  };

  const deletePanelWithUndo = (p: Panel, index: number) => {
    qc.setQueryData<Dashboard>(["dashboard", dash.id], (old) =>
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
          qc.setQueryData<Dashboard>(["dashboard", dash.id], (old) => {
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
    const res = await fetch(`/api/dashboards/${dash.id}/panels`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ spec: { ...p.spec, title: `${p.spec.title} (copy)` } }),
    });
    qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
    if (res.ok) toast(`Duplicated "${p.spec.title}"`);
  };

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

  const renderCard = (p: Panel, i: number) => (
    <ErrorBoundary>
      <PanelCard
        panel={p}
        refreshSeconds={dash.refreshSeconds}
        variables={[...variables, datetime]}
        editable={editMode}
        otherDashboards={otherDashboards}
        onDelete={() => deletePanelWithUndo(p, i)}
        onEdit={() => onEditPanel(p)}
        onDuplicate={() => duplicatePanel(p)}
        onCopyTo={(targetId, targetName) => copyPanelTo(p, targetId, targetName)}
        onCrossFilter={onCrossFilter}
        onTimeRangeSelect={hasDatetime ? onTimeRangeSelect : undefined}
      />
    </ErrorBoundary>
  );

  const stacked = mounted && width < 768;

  return (
    <div>
      <Breadcrumbs
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: dash.name }]}
      />
      <div className="flex items-center gap-1 mb-1">
        <h1 className="text-lg font-semibold">{dash.name}</h1>
        <span className="flex-1" />
        {(dash.options.showDatetime || usesDatetimeToken) && (
          <VariableValueControl variable={datetime} onChange={updateDatetime} />
        )}
        <AutoRefreshSelect
          value={(dash.refreshSeconds ?? 0) * 1000}
          onChange={(ms) => onPatch({ refreshSeconds: ms === 0 ? null : ms / 1000 })}
        />
        <ButtonGroup>
          <Button
            size="sm"
            variant="secondary"
            aria-label={dash.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            title={dash.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
            onClick={onTogglePin}
          >
            <Pin className={dash.pinned ? "size-3.5 fill-current" : "size-3.5"} />
          </Button>
          <Button
            size="sm"
            variant="secondary"
            aria-label="Dashboard settings"
            title="Dashboard settings"
            nativeButton={false}
            render={<Link href={`/dashboards/${dash.id}/settings`} />}
          >
            <Settings2 className="size-3.5" />
          </Button>
          {editMode && (
            <>
              <Button size="sm" variant="secondary" onClick={() => setAdding(true)}>
                <Plus className="size-3.5" /> Add panel
              </Button>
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

      {variables.length > 0 && (
        <div className="flex items-center gap-3 mb-5 flex-wrap">
          {variables.map((v) => (
            <div key={v.name} className="flex items-center gap-1.5">
              <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {v.label || v.name}
              </span>
              <VariableValueControl variable={v} onChange={(patch) => updateVar(v.name, patch)} />
            </div>
          ))}
        </div>
      )}

      <div ref={containerRef} className={editMode ? undefined : "rgl-view"}>
        {!mounted ? null : stacked ? (
          <div className="space-y-3">
            {sortedPanels.map((p, i) => (
              <div key={p.id} style={{ height: p.h * 40 }}>
                {renderCard(p, i)}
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
              <div key={p.id}>{renderCard(p, i)}</div>
            ))}
          </GridLayout>
        )}
      </div>

      {adding && (
        <AddPanelModal dashboardId={dash.id} variables={[...variables, datetime]} onClose={() => setAdding(false)} />
      )}
      {duplicating && (
        <DuplicateDialog
          source={dash}
          onClose={() => setDuplicating(false)}
          onDuplicated={(newId) => {
            setDuplicating(false);
            qc.invalidateQueries({ queryKey: ["dashboard", dash.id] });
            // redirect via routing will happen in the page level or here
            window.location.href = `/dashboards/${newId}?edit=1`;
          }}
        />
      )}
    </div>
  );
}
