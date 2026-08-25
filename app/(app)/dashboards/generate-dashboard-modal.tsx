"use client";

// "Generate with AI" — the library's chevron menu entry point next to "New
// dashboard" (see page.tsx). Streams a whole-dashboard plan from
// /api/ai/dashboard (multiple panels + variables from one prompt, no
// execution — see app/api/ai/index.ts's planDashboard), shows a summary, and
// on Create hands the result to createDashboardFromExport — the same
// create-shell/PATCH-variables/POST-panels sequence the dashboard-import
// feature already uses, since the settled plan is exactly a DashboardExport
// once its panels have real x/y (packed server-side).
import { useState } from "react";
import { LayoutGrid, Rows3, Sparkles } from "lucide-react";
import { blockViewLabel, type AiDashboardPlan } from "@/lib/types";
import type { DashboardExport } from "@/lib/dashboard-export";
import { createDashboardFromExport } from "./create-dashboard-from-export";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Textarea } from "@/components/ui/textarea";
import { Switch } from "@/components/ui/switch";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { ConnectionScopePicker } from "@/components/connections/connection-scope-picker";
import { SchemaScopePicker } from "@/components/connections/schema-scope-picker";
import { useConnection } from "@/components/connections/use-connections";
import { AgentTrace, INITIAL_TRACE, appendTraceStep, traceLabelFor, type TraceStep } from "@/components/ai/agent-trace";
import { streamAiEvents } from "@/components/ai/ai-stream";
import { useAiScopePrefs } from "@/components/ai/use-ai-scope-prefs";
import { isAbortError } from "@/lib/is-abort-error";
import { useSignal } from "@/hooks/use-signal";
import { usePref } from "@/hooks/use-pref";
import { SCOPE_PREF_KEY } from "@/app/(app)/ai/ai-pref-keys";

export function GenerateDashboardModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: (dashboardId: string) => void;
}) {
  const [prompt, setPrompt] = useState("");
  // Same connection-scope preference the Ask AI page uses (ai.scope) — a
  // scope picked there is already what someone means by "my usual
  // connections" here too, and a pick made in this modal carries back to Ask
  // AI the same way.
  const [scope, setScope] = usePref<string[]>(SCOPE_PREF_KEY, []);
  const [busy, setBusy] = useState(false);
  const [trace, setTrace] = useState<TraceStep[] | undefined>();
  const [plan, setPlan] = useState<AiDashboardPlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const generateSignal = useSignal();

  const singleConnection = scope.length === 1 ? scope[0] : null;
  const { connection: singleConnectionInfo } = useConnection(singleConnection ?? undefined);
  const { schemaScope, setSchemaScope, autoDetectRelations, setAutoDetectRelations } = useAiScopePrefs(
    scope,
    singleConnectionInfo?.id ?? null,
  );

  const generate = async () => {
    setBusy(true);
    setError(null);
    setPlan(null);
    setTrace(INITIAL_TRACE);
    try {
      for await (const event of streamAiEvents<AiDashboardPlan>(
        "/api/ai/dashboard",
        {
          prompt,
          connections: scope,
          autoDetectRelations,
          schemas: schemaScope.length ? schemaScope : undefined,
        },
        generateSignal(),
      )) {
        const label = traceLabelFor(event);
        if (label) setTrace((t) => appendTraceStep(t, label));
        else if (event.type === "plan") setPlan(event.plan);
        else if (event.type === "error") setError(event.message);
      }
    } catch (e) {
      setError(isAbortError(e) ? "Stopped." : String(e));
    } finally {
      setBusy(false);
    }
  };

  const create = async () => {
    if (!plan) return;
    const exported: DashboardExport = {
      version: 1,
      name: plan.name,
      refreshSeconds: null,
      variables: plan.variables,
      panels: plan.panels.map(({ spec, x, y, w, h }) => ({ spec, x, y, w, h })),
    };
    const dashboardId = await createDashboardFromExport(exported);
    if (plan.wantsDateRange) {
      await fetch(`/api/dashboards/${dashboardId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ options: { showDatetime: true } }),
      });
    }
    onCreated(dashboardId);
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent showCloseButton className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-1.5">
            <Sparkles className="size-4" /> Generate a dashboard with AI
          </DialogTitle>
        </DialogHeader>
        {/* p-1, not p-0: overflow-y-auto clips anything drawn outside its
            box, and the Textarea's focus ring is drawn outside its border —
            with no padding here that ring gets cut off flush against this
            container's own edge instead of sitting clear of it. */}
        <div className="flex flex-col gap-3 max-h-[70vh] overflow-y-auto scrollbar-thin p-1 -m-1">
          <div className="flex items-center justify-between gap-2 flex-wrap">
            <div className="min-w-64 flex-1">
              <ConnectionScopePicker value={scope} onChange={setScope} autoSelectFirst />
            </div>
            {singleConnection && singleConnectionInfo?.engine === "postgres" && (
              <SchemaScopePicker
                connectionName={singleConnection}
                value={schemaScope}
                onChange={setSchemaScope}
                className="min-w-48"
              />
            )}
            <label className="flex items-center gap-2 text-[12px] select-none cursor-pointer text-muted-foreground">
              <Switch checked={autoDetectRelations} onCheckedChange={setAutoDetectRelations} />
              Guess relations
            </label>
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
          <AgentTrace steps={trace} running={busy} />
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
                  <div key={i} className="flex items-center gap-2 text-[12.5px] panel px-2.5 py-1.5">
                    <LayoutGrid className="size-3.5 shrink-0" style={{ color: "var(--muted-foreground-faint)" }} />
                    <span className="flex-1 min-w-0 truncate">{p.spec.title}</span>
                    <span style={{ color: "var(--muted-foreground)" }}>{blockViewLabel(p.spec.view)}</span>
                    <span className="tag" style={{ fontSize: 10 }}>
                      {p.w}×{p.h}
                    </span>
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
              {plan.wantsDateRange && (
                <div className="flex items-center gap-1.5 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                  <Rows3 className="size-3.5" /> Date-range picker enabled
                </div>
              )}
            </div>
          )}
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          <AsyncButton disabled={!plan} onClick={create}>
            Create dashboard
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
