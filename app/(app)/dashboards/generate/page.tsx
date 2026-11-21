"use client";

import { usePermission } from "@/hooks/permission";
import { useState, useEffect } from "react";
import { NUL } from "@/lib/utils";
import { EMPTY_ARRAY } from "@/lib/empty";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Rows3, Sparkles, TriangleAlert } from "lucide-react";
import { createDashboardFromExport } from "../create-dashboard-from-export";
import { dashboardExport, readyPanels } from "./draft-export";
import { PanelDraftRow } from "./panel-draft-row";
import { useDashboardGeneration } from "./use-dashboard-generation";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Card, CardContent, CardFooter } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { AgentTrace } from "@/components/ai/agent-trace";
import { AiSettings, type AiSettingsValue } from "@/components/ai/ai-settings";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useKey } from "@/hooks/key";
import { usePref } from "@/hooks/pref";
import { SCOPE_PREF_KEY, genKey } from "@/lib/gen-key";
import { config } from "@/config/client";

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
  const { loading: authLoading } = useAuth();
  const { canEdit } = usePermission();
  useRequireAccess(canEdit, { loading: authLoading, fallback: "/dashboards" });
  const [prompt, setPrompt] = useState("");
  const [scope, setScope] = usePref<string[]>(SCOPE_PREF_KEY, EMPTY_ARRAY);
  const generation = useDashboardGeneration();
  const { outline, drafts, busy } = generation;

  const { singleConnection, singleConnectionInfo, scopeIds, schemaScope, setSchemaScope } = useAiScopePrefs(scope);

  const settingKey = (name: string) => genKey("ai", name, scopeIds, schemaScope);
  const [settings, setSettings] = useState<AiSettingsValue>();
  const [wantsDateRange, setWantsDateRange] = usePref<boolean>(settingKey("dateRange"), true);

  const planKey = [prompt, ...scope.toSorted(), NUL, ...schemaScope.toSorted()].join(NUL);
  const [planInputs, setPlanInputs] = useState<string | null>(null);
  useEffect(() => {
    if (planInputs === null || planInputs === planKey || busy) return;
    generation.reset();
    setPlanInputs(null);
  }, [planKey, planInputs, busy, generation]);

  function generate() {
    setPlanInputs(planKey);
    void generation.generate({
      prompt,
      connections: scope,
      schemas: schemaScope.length ? schemaScope : undefined,
      wantsDateRange,
      maxExplorationSteps: settings?.maxExplorationSteps,
      temperature: settings?.temperature,
      autoDetectRelations: settings?.autoDetectRelations,
    });
  }

  useKey(
    "Escape",
    () => {
      if (document.querySelector(TRANSIENT_OVERLAY)) return;
      generation.stop();
    },
    { enabled: busy },
  );

  const ready = readyPanels(drafts).length;
  const allReady = ready > 0 && ready === drafts.length;

  async function create() {
    if (!outline || ready === 0) return;
    const dashboardId = await createDashboardFromExport(dashboardExport(outline, drafts));
    useDashboards.invalidate(qc);
    router.push(`/dashboards/${dashboardId}?edit=true`);
  }

  return (
    <div className="container mx-auto">
      <Breadcrumbs
        className="mb-4"
        items={[{ label: "Home", link: "/" }, { label: "Dashboards", link: "/dashboards" }, { label: "Generate with AI" }]}
      />
      <div className="mb-6">
        <h1 className="text-xl font-semibold mb-1 flex items-center gap-1.5">
          <Sparkles className="size-4.5" /> Generate a dashboard with AI
        </h1>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Describe what you want — the panels are outlined first, then each one is built and checked on its own.
        </p>
      </div>

      <Card>
        <CardContent className="flex flex-col gap-3">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="min-w-64 flex-1">
              <ConnectionsPicker value={scope} onChange={setScope} />
            </div>
            {singleConnection && singleConnectionInfo?.engine === "postgres" && (
              <SchemaScopePicker connectionName={singleConnection} value={schemaScope} onChange={setSchemaScope} className="min-w-48" />
            )}
            <div className="flex items-center gap-3">
              <label className="flex items-center gap-2 text-[12.5px] select-none cursor-pointer">
                <Switch checked={wantsDateRange} onCheckedChange={setWantsDateRange} />
                Date range filter
              </label>
              <AiSettings
                prefKey={settingKey("settings")}
                defaults={{ maxExplorationSteps: config.LLM_DASHBOARD_MAX_EXPLORATION_STEPS }}
                explorationStepsCeiling={config.LLM_DASHBOARD_PANEL_STEPS_CEILING}
                onChange={setSettings}
              />
            </div>
          </div>

          <Textarea
            autoFocus
            placeholder='e.g. "orders by status this month, revenue by day, and a customers table — filterable by order status"'
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            rows={3}
          />

          {busy ? (
            <Button variant="secondary" onClick={generation.stop} className="self-start">
              Stop
            </Button>
          ) : (
            <Button disabled={!prompt.trim() || scope.length === 0} onClick={generate} className="self-start">
              <Sparkles className="size-3.5" /> Generate
            </Button>
          )}
          <AgentTrace steps={generation.trace} dbml={generation.dbml} running={generation.planning} />
          {generation.error && (
            <div
              className="rounded-md border px-3 py-2.5 text-[13px]"
              style={{ color: "var(--destructive)", borderColor: "rgba(229,83,75,.4)" }}
            >
              {generation.error}
            </div>
          )}

          {outline && (
            <div className="border-t border-border pt-3 mt-1 space-y-3">
              <div className="flex items-center gap-2">
                <div className="text-[13px] font-medium flex-1 min-w-0 truncate">{outline.name}</div>
                <span className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                  {ready} of {drafts.length} panels ready
                </span>
              </div>
              <div className="space-y-1.5">
                {drafts.map((draft) => (
                  <PanelDraftRow key={draft.brief.id} draft={draft} onRetry={(id) => void generation.retry(id)} />
                ))}
              </div>
              {outline.variables.length > 0 && (
                <div className="space-y-1.5">
                  <div className="text-[11px] font-semibold tracking-wide uppercase" style={{ color: "var(--muted-foreground-faint)" }}>
                    Variables
                  </div>
                  {outline.variables.map((v) => (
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
              {outline.warnings.length > 0 && (
                <div
                  className="rounded-md border px-3 py-2.5 text-[12px] space-y-1"
                  style={{
                    color: "var(--warning)",
                    borderColor: "color-mix(in srgb, var(--warning) 40%, transparent)",
                  }}
                >
                  {outline.warnings.map((w, i) => (
                    <div key={i} className="flex items-start gap-1.5">
                      <TriangleAlert className="size-3.5 shrink-0 mt-px" />
                      <span className="min-w-0">{w}</span>
                    </div>
                  ))}
                </div>
              )}
              {outline.wantsDateRange && (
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
          <AsyncButton disabled={busy || ready === 0} onClick={create}>
            {allReady || ready === 0 ? "Create dashboard" : `Save ${ready} ${ready === 1 ? "panel" : "panels"}`}
          </AsyncButton>
        </CardFooter>
      </Card>
    </div>
  );
}
