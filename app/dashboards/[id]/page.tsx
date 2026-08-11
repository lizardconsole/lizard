"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Dashboard, Panel } from "@/lib/types";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboards } from "@/components/charts/use-dashboards";
import { useQueryParams } from "@/hooks/use-query-param";
import {
  applySearchParamsToVariables,
  withVariablesInSearchParams,
  applySearchParamsToDatetime,
  withDatetimeInSearchParams,
  defaultDatetimeVariable,
} from "@/lib/dashboard-variables";

import { SoloDashboardView } from "./solo-view";
import { GridDashboardView } from "./grid-view";
import { EditPanelModal } from "./edit-panel-modal";
import { AddPanelModal } from "./add-panel-modal";

export default function DashboardPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [editing, setEditing] = useState<Panel | null>(null);
  const [addingPanel, setAddingPanel] = useState(false);
  const searchParams = useSearchParams();

  const [varValues, setVarValues] = useState<any[]>([]);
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

  const sortedPanels = useMemo(() => {
    if (!dash) return [];
    return [...dash.panels].sort((a, b) => a.y - b.y || a.x - b.x);
  }, [dash]);

  const layout = dash?.options.layout ?? (sortedPanels.length === 1 ? "solo" : "grid");
  // A solo page has at most one panel by construction — adding a second
  // promotes it to grid (see the panels route) — so this alone is enough,
  // including the 0-panel case: a freshly created solo dashboard hasn't
  // added its one panel yet, and should still get the solo shell.
  const isPageSolo = layout === "solo";

  // `?edit=true` (the library's "New dashboard" and the duplicate flow both
  // land here) means "there's exactly one useful thing to do here — do it".
  // For a fresh solo page that's adding its one panel: the add flow opens
  // directly, the same way an existing panel's Edit button opens its editor
  // directly, instead of stopping at an empty-state screen first.
  const [{ edit: openEdit }, setEditParam] = useQueryParams(["edit"], 0, { edit: Boolean });
  const autoAddedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!dash || !isPageSolo || sortedPanels.length > 0 || !openEdit) return;
    if (autoAddedFor.current === dash.id) return;
    autoAddedFor.current = dash.id;
    setAddingPanel(true);
    setEditParam({ edit: null });
  }, [dash, isPageSolo, sortedPanels.length, openEdit, setEditParam]);

  useEffect(() => {
    if (dash && varsInitializedFor.current !== dash.id) {
      setVarValues(applySearchParamsToVariables(dash.variables, searchParams));
      setDatetime(applySearchParamsToDatetime(defaultDatetimeVariable(dash.options.datetimeDefault), searchParams));
      varsInitializedFor.current = dash.id;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dash]);

  const { data: allDashboards } = useDashboards();
  const otherDashboards = (allDashboards ?? []).filter((d) => d.id !== id && d.options?.layout !== "solo");

  const updateVar = (name: string, patch: any) => {
    const next = varValues.map((v) => (v.name === name ? { ...v, ...patch } : v));
    setVarValues(next);
    router.replace(`?${withVariablesInSearchParams(new URLSearchParams(searchParams), next)}`, { scroll: false });
  };

  const updateDatetime = (patch: any) => {
    const next = { ...datetime, ...patch } as typeof datetime;
    setDatetime(next);
    router.replace(`?${withDatetimeInSearchParams(new URLSearchParams(searchParams), next)}`, { scroll: false });
  };

  const crossFilter = (field: string, value: string) => {
    if (varValues.some((v) => v.name === field)) updateVar(field, { value });
  };

  const handleTimeRangeSelect = (from: string, to: string) => updateDatetime({ from, to });

  const patch = async (fields: { name?: string; refreshSeconds?: number | null }) => {
    await fetch(`/api/dashboards/${id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(fields),
    });
    qc.invalidateQueries({ queryKey: ["dashboard", id] });
    useDashboards.invalidate(qc);
  };

  const togglePin = async () => {
    if (!dash) return;
    const next = !dash.pinned;
    qc.setQueryData<Dashboard>(["dashboard", id], (old) => (old ? { ...old, pinned: next } : old));
    await fetch(`/api/dashboards/${id}/pin`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: next }),
    });
    useDashboards.invalidate(qc);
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
    <>
      {isPageSolo ? (
        <SoloDashboardView
          dash={dash}
          panel={sortedPanels[0] ?? null}
          variables={varValues}
          datetime={datetime}
          updateVar={updateVar}
          updateDatetime={updateDatetime}
          onCrossFilter={crossFilter}
          onTimeRangeSelect={handleTimeRangeSelect}
          onTogglePin={togglePin}
          onEditPanel={() => setEditing(sortedPanels[0])}
          onAddPanel={() => setAddingPanel(true)}
          onPatch={patch}
        />
      ) : (
        <GridDashboardView
          dash={dash}
          sortedPanels={sortedPanels}
          variables={varValues}
          datetime={datetime}
          updateVar={updateVar}
          updateDatetime={updateDatetime}
          onCrossFilter={crossFilter}
          onTimeRangeSelect={handleTimeRangeSelect}
          onTogglePin={togglePin}
          onPatch={patch}
          otherDashboards={otherDashboards}
        />
      )}

      {/* Solo view has no draft/edit-mode session — edits persist immediately,
          so this modal (and the add-panel one below) is only ever reached
          from SoloDashboardView; the grid view owns its own draft-aware
          instances of both, rendered inside GridDashboardView itself. */}
      {editing && (
        <EditPanelModal
          panel={editing}
          variables={[...varValues, datetime]}
          onClose={() => setEditing(null)}
          onSave={async (spec) => {
            const res = await fetch(`/api/panels/${editing.id}`, {
              method: "PATCH",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ spec }),
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body.error ?? "Couldn't save panel");
            }
            qc.invalidateQueries({ queryKey: ["dashboard", id] });
          }}
        />
      )}

      {addingPanel && (
        <AddPanelModal
          variables={[...varValues, datetime]}
          onClose={() => setAddingPanel(false)}
          onAdd={async (spec) => {
            const res = await fetch(`/api/dashboards/${dash.id}/panels`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ spec }),
            });
            if (!res.ok) {
              const body = await res.json().catch(() => ({}));
              throw new Error(body.error ?? "Couldn't add panel");
            }
            qc.invalidateQueries({ queryKey: ["dashboard", id] });
          }}
        />
      )}
    </>
  );
}
