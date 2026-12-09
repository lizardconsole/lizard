"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";
import { canonicalPkKey } from "@/lib/data/pk-key";
import { useRowHistory } from "./use-row-history";
import { useComments } from "./use-comments";
import { invalidateRows, invalidateRecordEntry } from "./data-queries";
import type { LiveEvent } from "@/lib/types";
import { usePageVisible } from "@/hooks/visibility";

const HIDDEN_GRACE_MS = 30_000;

export interface UseLiveUpdatesArgs {
  connection: string;
  connectionId: string | undefined;
  schema: string | undefined;
  resolvedSchema?: string;
  table: string;
  pk?: Record<string, unknown>;
  enabled?: boolean;
}

export function useLiveUpdates({ connection, connectionId, schema, resolvedSchema, table, pk, enabled = true }: UseLiveUpdatesArgs): void {
  const qc = useQueryClient();
  const pkParam = pk && Object.keys(pk).length > 0 ? JSON.stringify(pk) : undefined;
  const visible = usePageVisible((isVisible) => {
    if (!isVisible || !enabled || !connectionId) return;
    invalidateRows(qc, { connection, schema, table });
    if (!pk) return;
    invalidateRecordEntry(qc, { connection, schema, table, pk });
    useRowHistory.invalidate(qc, { connection, schema, table, pk });
    if (resolvedSchema) useComments.invalidate(qc, { connectionId, schema: resolvedSchema, table, pk });
  }, HIDDEN_GRACE_MS);

  useEffect(() => {
    if (!enabled || !connectionId || !visible) return;
    const controller = new AbortController();

    (async () => {
      const url = dataApiUrl({ connection, table, schema, path: "live" });
      for await (const event of request.sse<LiveEvent>(url, {
        signal: controller.signal,
        ...(pkParam !== undefined && { params: { pk: pkParam } }),
      })) {
        if (event.type === "row") {
          invalidateRows(qc, { connection, schema, table });
          if (pk && event.pk && canonicalPkKey(event.pk) === canonicalPkKey(pk)) {
            invalidateRecordEntry(qc, { connection, schema, table, pk });
            useRowHistory.invalidate(qc, { connection, schema, table, pk });
          }
        } else if (event.type === "comment" && pk && resolvedSchema) {
          useComments.invalidate(qc, { connectionId, schema: resolvedSchema, table, pk });
        }
      }
    })();

    return () => controller.abort();
  }, [enabled, visible, connection, connectionId, schema, resolvedSchema, table, pkParam, qc]);
}
