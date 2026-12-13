"use client";

import type { Dashboard, DashboardVariable } from "@/lib/types";
import { useEffect, useMemo, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useIsFetching } from "@tanstack/react-query";
import {
  applySearchParamsToDatetime,
  applySearchParamsToVariables,
  clearedVariable,
  defaultDatetimeVariable,
  dependentVariableNames,
  withDatetimeInSearchParams,
  withVariablesInSearchParams,
} from "@/lib/dashboard-variables";

const START_GRACE_MS = 1_500;
const IDLE_TIMEOUT_MS = 2_000;

type DatetimeVariable = Extract<DashboardVariable, { type: "daterange" }>;

interface VariablesState {
  variables: DashboardVariable[];
  datetime: DatetimeVariable;
}

interface LocalVariablesState {
  base: VariablesState;
  current: VariablesState;
}

export interface DashboardVariablesControls extends VariablesState {
  updateVar(name: string, patch: Partial<DashboardVariable>): void;
  updateDatetime(patch: Partial<DatetimeVariable>): void;
}

function withDependentsCleared(variables: DashboardVariable[], changed: string): DashboardVariable[] {
  const dependents = dependentVariableNames(changed, variables);
  if (dependents.size === 0) return variables;
  return variables.map((v) => (dependents.has(v.name) ? clearedVariable(v) : v));
}

export function useDashboardVariables(dash: Dashboard | undefined): DashboardVariablesControls {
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
      withVariablesInSearchParams(new URLSearchParams(searchParams), next.variables),
      next.datetime,
    );
    router.replace(`?${params}`, { scroll: false });
  }

  function updateVar(name: string, patch: Partial<DashboardVariable>) {
    const patched = state.variables.map((v) => (v.name === name ? ({ ...v, ...patch } as DashboardVariable) : v));
    commit({ ...state, variables: withDependentsCleared(patched, name) });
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

function whenIdle(callback: () => void): () => void {
  if (typeof window.requestIdleCallback === "function") {
    const id = window.requestIdleCallback(callback, { timeout: IDLE_TIMEOUT_MS });
    return () => window.cancelIdleCallback(id);
  }
  const timer = setTimeout(callback, IDLE_TIMEOUT_MS);
  return () => clearTimeout(timer);
}

export function usePrefetchWhenIdle(): boolean {
  const fetching = useIsFetching({ queryKey: ["panel"] });
  const [started, setStarted] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (fetching > 0) setStarted(true);
  }, [fetching]);

  useEffect(() => {
    if (started) return;
    const timer = setTimeout(() => setStarted(true), START_GRACE_MS);
    return () => clearTimeout(timer);
  }, [started]);

  useEffect(() => {
    if (ready || !started || fetching > 0) return;
    return whenIdle(() => setReady(true));
  }, [ready, started, fetching]);

  return ready;
}
