"use client";

import type { DashboardNamePatch, IdParams } from "@/lib/types";
import { useEffect, useMemo, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Dashboard } from "@/lib/types";
import { request } from "@/lib/request";
import { Skeleton } from "@/components/ui/skeleton";
import { useDashboards } from "@/components/charts/use-dashboards";
import {
  applySearchParamsToVariables,
  withVariablesInSearchParams,
  applySearchParamsToDatetime,
  withDatetimeInSearchParams,
  defaultDatetimeVariable,
} from "@/lib/dashboard-variables";

import { GridDashboardView } from "./grid-view";

export default function DashboardPage() {
  const { id } = useParams<IdParams>();
  const router = useRouter();
  const qc = useQueryClient();
  const searchParams = useSearchParams();

  const [varValues, setVarValues] = useState<any[]>([]);
  const [datetime, setDatetime] = useState(defaultDatetimeVariable());

  const { data: dash, error } = useQuery<Dashboard>({
    queryKey: ["dashboard", id],
    queryFn: ({ signal }) => request<Dashboard>(`/api/dashboards/${id}`, { signal }),
  });

  const sortedPanels = useMemo(() => {
    if (!dash) return [];
    return dash.panels.toSorted((a, b) => a.y - b.y || a.x - b.x);
  }, [dash]);

  useEffect(() => {
    if (!dash) return;
    setVarValues(applySearchParamsToVariables(dash.variables, searchParams));
    setDatetime(applySearchParamsToDatetime(defaultDatetimeVariable(dash.options.datetimeDefault), searchParams));
  }, [dash, searchParams]);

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
      updateVar={updateVar}
      updateDatetime={updateDatetime}
      onCrossFilter={crossFilter}
      onTimeRangeSelect={handleTimeRangeSelect}
      onPatch={patch}
    />
  );
}
