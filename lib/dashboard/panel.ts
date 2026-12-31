"use client";

import type { PanelLayoutItem, PanelResult } from "@/lib/types";
import { useEffect, useRef } from "react";
import { useQuery, useQueryClient, type QueryClient, type QueryFunction } from "@tanstack/react-query";
import { useTimeout } from "@/hooks/timer";

const PANEL_CANCEL_DELAY = 1_000;

export class WaitingForVariablesError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WaitingForVariablesError";
  }
}

export interface PanelQueryOptions {
  panel: PanelLayoutItem;
  enabled: boolean;
  queryKey: readonly unknown[];
  queryFn: QueryFunction<PanelResult>;
}

export interface PanelQueryState {
  data: PanelResult | undefined;
  error: Error | null;
  isPending: boolean;
}

function retryQuery(failures: number, error: Error): boolean {
  return failures < 1 && !(error instanceof WaitingForVariablesError);
}

export function usePanelQuery({ panel, enabled, queryKey, queryFn }: PanelQueryOptions): PanelQueryState {
  const qc = useQueryClient();
  const fullKey = usePanelQuery.key(panel.id, ...queryKey);
  const cancelled = useRef(false);
  const { data, error, isPending, isFetching, refetch } = useQuery<PanelResult>({
    enabled,
    queryKey: fullKey,
    queryFn,
    retry: retryQuery,
    staleTime: 30_000,
  });

  useTimeout(
    () => {
      cancelled.current = true;
      void qc.cancelQueries({ queryKey: fullKey, exact: true });
    },
    { delay: PANEL_CANCEL_DELAY, enabled: !enabled && isFetching },
  );

  useEffect(() => {
    if (!enabled || !cancelled.current) return;
    cancelled.current = false;
    void refetch();
  }, [enabled, refetch]);

  return { data, error, isPending };
}

export namespace usePanelQuery {
  const SCOPE = "panel";

  export function key(id: string, ...rest: unknown[]): unknown[] {
    return [SCOPE, id, ...rest];
  }

  export function refetchActive(qc: QueryClient): Promise<void> {
    return qc.refetchQueries({ queryKey: [SCOPE], type: "active" }, { cancelRefetch: false });
  }

  export function invalidate(qc: QueryClient, id: string, ...rest: unknown[]): Promise<void> {
    return qc.invalidateQueries({ queryKey: key(id, ...rest) });
  }
}
