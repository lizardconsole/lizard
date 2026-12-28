"use client";

import type { DashboardNamePatch, IdParams } from "@/lib/types";
import { useMemo } from "react";
import { useParams } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { isDateRange } from "@/lib/dashboard-variables";
import { request } from "@/lib/request";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboard, useDashboards } from "@/components/charts/hooks";

import { GridDashboardView } from "./grid-view";
import { useDashboardVariables } from "./hooks";

export default function DashboardPage() {
  const { id } = useParams<IdParams>();
  const qc = useQueryClient();

  const { data: dash, error } = useDashboard(id);

  const sortedPanels = useMemo(() => {
    if (!dash) return [];
    return dash.panels.toSorted((a, b) => a.y - b.y || a.x - b.x);
  }, [dash]);

  const { variables: varValues, datetime, updateVar, updateDatetime } = useDashboardVariables(dash);

  const crossFilter = (field: string, value: string) => {
    const variable = varValues.find((v) => v.name === field);
    if (!variable || isDateRange(variable)) return;
    updateVar(field, variable.type === "multiselect" ? { values: [value] } : { value });
  };

  const handleTimeRangeSelect = (from: string, to: string) => updateDatetime({ from, to });

  const patch = async (fields: DashboardNamePatch) => {
    await request.patch(`/api/dashboards/${id}`, fields);
    void useDashboard.invalidate(qc, id);
    useDashboards.invalidate(qc);
  };

  if (error) return <div className="text-destructive">{(error as Error).message}</div>;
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
    />
  );
}
