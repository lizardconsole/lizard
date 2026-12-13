"use client";

import type { DashboardNamePatch, IdParams } from "@/lib/types";
import { useMemo } from "react";
import { useParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Dashboard } from "@/lib/types";
import { request } from "@/lib/request";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboards } from "@/components/charts/hooks";

import { GridDashboardView } from "./grid-view";
import { useDashboardVariables } from "./hooks";

export default function DashboardPage() {
  const { id } = useParams<IdParams>();
  const qc = useQueryClient();

  const { data: dash, error } = useQuery<Dashboard>({
    queryKey: ["dashboard", id],
    queryFn: ({ signal }) => request<Dashboard>(`/api/dashboards/${id}`, { signal }),
  });

  const sortedPanels = useMemo(() => {
    if (!dash) return [];
    return dash.panels.toSorted((a, b) => a.y - b.y || a.x - b.x);
  }, [dash]);

  const { variables: varValues, datetime, autofilled, updateVar, autofillVar, updateDatetime } = useDashboardVariables(dash);

  const crossFilter = (field: string, value: string) => {
    const variable = varValues.find((v) => v.name === field);
    if (!variable || variable.type === "daterange") return;
    updateVar(field, variable.type === "multiselect" ? { values: [value] } : { value });
  };

  const handleTimeRangeSelect = (from: string, to: string) => updateDatetime({ from, to });

  const patch = async (fields: DashboardNamePatch) => {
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
    <GridDashboardView
      dash={dash}
      sortedPanels={sortedPanels}
      variables={varValues}
      datetime={datetime}
      autofilled={autofilled}
      updateVar={updateVar}
      autofillVar={autofillVar}
      updateDatetime={updateDatetime}
      onCrossFilter={crossFilter}
      onTimeRangeSelect={handleTimeRangeSelect}
      onPatch={patch}
    />
  );
}
