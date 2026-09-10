"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import type { Dashboard } from "@/lib/types";
import { request } from "@/lib/request";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboards } from "@/components/charts/use-dashboards";
import { createQuerySchema } from "@/hooks/use-query-schema";
import {
  applySearchParamsToVariables,
  withVariablesInSearchParams,
  applySearchParamsToDatetime,
  withDatetimeInSearchParams,
  defaultDatetimeVariable,
  referencesVariable,
  DATETIME_VARIABLE_NAME,
} from "@/lib/dashboard-variables";

import { SoloDashboardView } from "./solo-view";
import { GridDashboardView } from "./grid-view";
import { EditPanelModal } from "./edit-panel-modal";
import { AddPanelModal } from "./add-panel-modal";

const useEditParams = createQuerySchema({ edit: z.coerce.boolean(), panel: z.string().default("") });

export default function DashboardPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const qc = useQueryClient();
  const [addingPanel, setAddingPanel] = useState(false);
  const searchParams = useSearchParams();

  const [varValues, setVarValues] = useState<any[]>([]);
  const [datetime, setDatetime] = useState(defaultDatetimeVariable());
  const varsInitializedFor = useRef<string | null>(null);

  const { data: dash, error } = useQuery<Dashboard>({
    queryKey: ["dashboard", id],
    queryFn: () => request<Dashboard>(`/api/dashboards/${id}`),
  });

  const sortedPanels = useMemo(() => {
    if (!dash) return [];
    return dash.panels.toSorted((a, b) => a.y - b.y || a.x - b.x);
  }, [dash]);

  const editorVariables = useMemo(() => {
    const usesDatetimeToken = sortedPanels.some((p) => referencesVariable(p.spec.query.sql, DATETIME_VARIABLE_NAME));
    return dash?.options.showDatetime || usesDatetimeToken ? [...varValues, datetime] : varValues;
  }, [sortedPanels, dash?.options.showDatetime, varValues, datetime]);

  const layout = dash?.options.layout ?? (sortedPanels.length === 1 ? "solo" : "grid");

  const isPageSolo = layout === "solo";

  const [{ edit: openEdit, panel: editingPanelId }, setEditParam] = useEditParams();
  const editing = editingPanelId && sortedPanels[0]?.id === editingPanelId ? sortedPanels[0] : null;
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

  const { data: dashboardsPage } = useDashboards();
  const otherDashboards = (dashboardsPage?.rows ?? []).filter((d) => d.id !== id && d.options?.layout !== "solo");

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
    await request.patch(`/api/dashboards/${id}`, fields);
    qc.invalidateQueries({ queryKey: ["dashboard", id] });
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
          onEditPanel={() => setEditParam({ panel: sortedPanels[0]?.id ?? null })}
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
          variables={editorVariables}
          onClose={() => setEditParam({ panel: null })}
          onSave={async (spec) => {
            await request.patch(`/api/panels/${editing.id}`, { spec });
            qc.invalidateQueries({ queryKey: ["dashboard", id] });
          }}
        />
      )}

      {addingPanel && (
        <AddPanelModal
          variables={editorVariables}
          onClose={() => setAddingPanel(false)}
          onAdd={async (spec) => {
            await request.post(`/api/dashboards/${dash.id}/panels`, { spec });
            qc.invalidateQueries({ queryKey: ["dashboard", id] });
          }}
        />
      )}
    </>
  );
}
