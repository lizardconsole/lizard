"use client";

import { useState, useEffect } from "react";
import { NUL } from "@/lib/utils";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { LayoutGrid, Rows3, Sparkles, TriangleAlert } from "lucide-react";
import { blockViewLabel, type AiDashboardEvent, type AiDashboardPlan } from "@/lib/types";
import { request } from "@/lib/request";
import type { DashboardExport } from "@/lib/dashboard-export";
import { toTimeRange } from "@/lib/date-presets";
import { createDashboardFromExport } from "../create-dashboard-from-export";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { isAbortError } from "@/lib/errors";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useSignal } from "@/hooks/signal";
import { useKey } from "@/hooks/key";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY, aiScopedPrefKey } from "@/lib/scope-pref-keys";
import { config } from "@/config/client";

interface DashboardAiSettings extends AiSettingsValue {
  wantsDateRange: boolean;
}

const TRANSIENT_OVERLAY = [
  "[data-slot=dialog-content]",
  "[data-slot=alert-dialog-content]",
  "[data-slot=popover-content]",
  "[data-slot=combobox-content]",
  "[data-slot=select-content]",
  "[data-slot=dropdown-menu-content]",
  "[data-slot=drawer-content]",
  "[data-slot=sheet-content]",
].join(",");

export default function GenerateDashboardPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const { isEditor, loading: authLoading } = useAuth();
  useRequireAccess(isEditor, { loading: authLoading, fallback: "/dashboards" });
  const [prompt, setPrompt] = useState("");
  const [scope, setScope] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [busy, setBusy] = useState(false);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [dbml, setDbml] = useState<string>("");
  const [plan, setPlan] = useState<AiDashboardPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generateSignal = useSignal();

  const { singleConnection, singleConnectionInfo, scopeIds, schemaScope, setSchemaScope } = useAiScopePrefs(scope);

  const settingKey = (name: string) => aiScopedPrefKey(name, scopeIds, schemaScope);
  const [settings, setSettings] = useState<DashboardAiSettings>();

  const planKey = [prompt, ...[...scope].sort(), NUL, ...[...schemaScope].sort()].join(NUL);
  const [planInputs, setPlanInputs] = useState<string | null>(null);
  useEffect(() => {
    if (planInputs !== null && planInputs !== planKey) {
      setPlan(null);
      setPlanInputs(null);
    }
  }, [planKey, planInputs]);

  const generate = async () => {
    setBusy(true);
    setError(null);
    setPlan(null);
    setPlanInputs(null);
    setTrace(INITIAL_TRACE);
    setDbml("");
    try {
      for await (const event of request.sse.post<AiDashboardEvent>(
        "/api/ai/dashboard",
        {
          prompt,
          connections: scope,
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
          setPlan(event.plan);
          setPlanInputs(planKey);
        } else if (event.type === "error") setError(event.message);
      }
    } catch (e) {
      setError(isAbortError(e) ? "Stopped." : String(e));
    } finally {
      setBusy(false);
    }
  };

  useKey(
    "Escape",
    () => {
      if (document.querySelector(TRANSIENT_OVERLAY)) return;
      generateSignal.abort();
    },
    { enabled: busy },
  );

  const create = async () => {
    if (!plan) return;
    const exported: DashboardExport = {
      version: 1,
      name: plan.name,
      refreshSeconds: null,
      showDatetime: plan.wantsDateRange,
      datetimeDefault: plan.datetimeDefault ? toTimeRange(plan.datetimeDefault) : null,
      variables: plan.variables,
      panels: plan.panels.map(({ spec, x, y, w, h }) => ({ spec, x, y, w, h })),
    };
    const dashboardId = await createDashboardFromExport(exported);
    useDashboards.invalidate(qc);
    router.push(`/dashboards/${dashboardId}?edit=true`);
  };

  return (
    <div className="container mx-auto">
      <Breadcrumbs
        className="mb-4"
        items={[
          { label: "Home", link: "/" },
          { label: "Dashboards", link: "/dashboards" },
          { label: "Generate with AI" },
        ]}
      />
      <div className="mb-6">
        <h1 className="text-xl font-semibold mb-1 flex items-center gap-1.5">
          <Sparkles className="size-4.5" /> Generate a dashboard with AI
        </h1>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Describe what you want — panels, filters, layout are proposed together from one prompt.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="min-w-64 flex-1">
              <ConnectionScopePicker value={scope} onChange={setScope} />
            </div>
            {singleConnection && singleConnectionInfo?.engine === "postgres" && (
              <SchemaScopePicker
                connectionName={singleConnection}
                value={schemaScope}
                onChange={setSchemaScope}
                className="min-w-48"
              />
            )}
            <AiSettings<DashboardAiSettings>
              prefKey={settingKey("settings")}
              defaults={{ wantsDateRange: true, maxExplorationSteps: config.AI_DASHBOARD_MAX_EXPLORATION_STEPS }}
              onChange={setSettings}
            >
              {(value, onChange) => (
                <label className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer">
                  <Switch
                    checked={value.wantsDateRange}
                    onCheckedChange={(checked) => onChange({ ...value, wantsDateRange: checked })}
                  />
                  Date range filter
                </label>
              )}
            </AiSettings>
          </div>

          <Textarea
            autoFocus
            placeholder='e.g. "orders by status this month, revenue by day, and a customers table — filterable by order status"'
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
          />

          {busy ? (
            <Button variant="secondary" onClick={generateSignal.abort} className="self-start">
              Stop
            </Button>
          ) : (
            <Button disabled={!prompt.trim() || scope.length === 0} onClick={generate} className="self-start">
              <Sparkles className="size-3.5" /> Generate
            </Button>
          )}
          <AgentTrace steps={trace} dbml={dbml} running={busy} />
          {error && (
            <div
              className="rounded-md border px-3 py-2.5 text-[13px]"
              style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
            >
              {error}
            </div>
          )}

          {plan && (
            <div className="border-t border-border pt-3 mt-1 space-y-3">
              <div className="text-[13px] font-medium">{plan.name}</div>
              <div className="space-y-1.5">
                {plan.panels.map((p, i) => (
                  <div key={i} className="panel px-2.5 py-1.5">
                    <div className="flex items-center gap-2 text-[12.5px]">
                      <LayoutGrid className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
                      <span className="flex-1 min-w-0 truncate">{p.spec.title}</span>
                      <span style={{ color: "var(--muted-foreground)" }}>{blockViewLabel(p.spec.view)}</span>
                      <span className="tag" style={{ fontSize: 10 }}>
                        {p.w}×{p.h}
                      </span>
                    </div>
                    {p.validationWarning && (
                      <div className="flex items-start gap-1.5 text-[11.5px] mt-1" style={{ color: "var(--warning)" }}>
                        <TriangleAlert className="size-3.5 shrink-0 mt-px" />
                        <span className="min-w-0">{p.validationWarning}</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
              {plan.variables.length > 0 && (
                <div className="space-y-1.5">
                  <div
                    className="text-[11px] font-semibold tracking-wide uppercase"
                    style={{ color: "var(--muted-foreground-faint)" }}
                  >
                    Variables
                  </div>
                  {plan.variables.map((v) => (
                    <div key={v.name} className="flex items-center gap-2 text-[12.5px] panel px-2.5 py-1.5">
                      <span className="flex-1 min-w-0 truncate">{v.label}</span>
                      <span className="tag" style={{ fontSize: 10 }}>
                        {v.type}
                        {v.type === "select" && v.multi ? " · multi" : ""}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {Boolean(plan.planWarnings?.length || plan.variableWarnings?.length) && (
                <div
                  className="rounded-md border px-3 py-2.5 text-[12px] space-y-1"
                  style={{
                    color: "var(--warning)",
                    borderColor: "color-mix(in srgb, var(--warning) 40%, transparent)",
                  }}
                >
                  {plan.planWarnings?.map((w, i) => (
                    <div key={`p${i}`} className="flex items-start gap-1.5">
                      <TriangleAlert className="size-3.5 shrink-0 mt-px" />
                      <span className="min-w-0">{w}</span>
                    </div>
                  ))}
                  {plan.variableWarnings?.map((w) => (
                    <div key={w.name} className="flex items-start gap-1.5">
                      <TriangleAlert className="size-3.5 shrink-0 mt-px" />
                      <span className="min-w-0">
                        Filter “{w.name}” still fails: {w.error}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              {plan.wantsDateRange && (
                <div className="flex items-center gap-1.5 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                  <Rows3 className="size-3.5" /> Date-range picker enabled
                </div>
              )}
            </div>
          )}
        </CardContent>
        <CardFooter className="justify-end gap-2">
          <Button variant="secondary" onClick={() => router.push("/dashboards")}>
            Cancel
          </Button>
          <AsyncButton disabled={!plan} onClick={create}>
            Create dashboard
          </AsyncButton>
        </CardFooter>
      </Card>
    </div>
  );
}
