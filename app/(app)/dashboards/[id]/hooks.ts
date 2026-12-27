"use client";

import type { DashboardVariable, DashboardView, VariableView } from "@/lib/types";
import { useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { z } from "zod";
import { createLocalStorage } from "@/hooks/localstorage";
import { dashboardRowSchema } from "@/lib/schemas/dashboard";
import { panelSchema } from "@/lib/schemas/block-spec";
import {
  applySearchParamsToDatetime,
  applySearchParamsToVariables,
  clearedVariable,
  defaultDatetimeVariable,
  dependentVariableNames,
  withDatetimeInSearchParams,
  withVariablesInSearchParams,
} from "@/lib/dashboard-variables";

const draftPanelSchema = z.object({ id: z.string(), dashboardId: z.string() }).and(panelSchema);

const dashboardDraftSchema = z.object({
  base: z.string(),
  panels: z.array(draftPanelSchema),
  rows: z.array(dashboardRowSchema),
});

export const useDashboardDraft = createLocalStorage(
  (dashboardId: string) => `dashboard.drafts.${dashboardId}`,
  dashboardDraftSchema.nullable(),
  {
    default: null,
  },
);

type DatetimeVariable = Extract<DashboardVariable, { type: "daterange" }>;

export type VariablePatch = Partial<VariableView>;

interface VariablesState {
  variables: VariableView[];
  datetime: DatetimeVariable;
}

interface LocalVariablesState {
  base: VariablesState;
  current: VariablesState;
}

export interface DashboardVariablesControls extends VariablesState {
  updateVar(name: string, patch: VariablePatch): void;
  updateDatetime(patch: Partial<DatetimeVariable>): void;
}

function withDependentsCleared(variables: VariableView[], changed: string): VariableView[] {
  const dependents = dependentVariableNames(changed, variables);
  if (dependents.size === 0) return variables;
  return variables.map((v) => (dependents.has(v.name) ? clearedVariable(v) : v));
}

export function useDashboardVariables(dash: Pick<DashboardView, "variables" | "options"> | undefined): DashboardVariablesControls {
  const router = useRouter();
  const searchParams = useSearchParams();
  const base = useMemo(
    (): VariablesState => ({
      variables: dash ? applySearchParamsToVariables(dash.variables, searchParams) : [],
      datetime: applySearchParamsToDatetime(defaultDatetimeVariable(dash?.options.datetimeDefault), searchParams),
    }),
    [dash, searchParams],
  );
  const [local, setLocal] = useState<LocalVariablesState | null>(null);
  const state = local?.base === base ? local.current : base;

  function commit(next: VariablesState) {
    setLocal({ base, current: next });
    const params = withDatetimeInSearchParams(
      withVariablesInSearchParams(new URLSearchParams(searchParams), next.variables, dash?.variables ?? []),
      next.datetime,
      defaultDatetimeVariable(dash?.options.datetimeDefault),
    );
    router.replace(`?${params}`, { scroll: false });
  }

  function patchedVariables(variables: VariableView[], name: string, patch: VariablePatch): VariableView[] {
    const patched = variables.map((v) => (v.name === name ? ({ ...v, ...patch } as VariableView) : v));
    return withDependentsCleared(patched, name);
  }

  function updateVar(name: string, patch: VariablePatch) {
    commit({ ...state, variables: patchedVariables(state.variables, name, patch) });
  }

  function updateDatetime(patch: Partial<DatetimeVariable>) {
    commit({
      datetime: { ...state.datetime, ...patch },
      variables: withDependentsCleared([...state.variables, state.datetime], state.datetime.name).filter(
        (v) => v.name !== state.datetime.name,
      ),
    });
  }

  return { ...state, updateVar, updateDatetime };
}
