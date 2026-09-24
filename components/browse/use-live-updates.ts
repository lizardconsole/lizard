"use client";

import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import { dataApiUrl } from "./data-api";
import { canonicalPkKey } from "@/lib/data/pk-key";
import type { LiveEvent } from "@/lib/types";

export interface UseLiveUpdatesArgs {
  connection: string;
  connectionId: string | undefined;
  schema: string | undefined;
  table: string;
  pk?: Record<string, unknown>;
  enabled?: boolean;
}

export function useLiveUpdates({
  connection,
  connectionId,
  schema,
  table,
  pk,
  enabled = true,
}: UseLiveUpdatesArgs): void {
  const qc = useQueryClient();
  const pkParam = pk && Object.keys(pk).length > 0 ? JSON.stringify(pk) : undefined;

  useEffect(() => {
    if (!enabled || !connectionId || !schema) return;
    const controller = new AbortController();

    (async () => {
      const url = dataApiUrl({ connection, table, schema, path: "live" });
      for await (const event of request.sse<LiveEvent>(url, {
        signal: controller.signal,
        ...(pkParam !== undefined && { params: { pk: pkParam } }),
      })) {
        if (event.type === "row") {
          qc.invalidateQueries({ queryKey: ["rows", connection, schema, table] });
          if (pkParam && event.pk && canonicalPkKey(event.pk) === canonicalPkKey(JSON.parse(pkParam))) {
            qc.invalidateQueries({ queryKey: ["record", connection, schema, table, pkParam] });
            qc.invalidateQueries({ queryKey: ["row-history", connection, schema, table, JSON.parse(pkParam)] });
          }
        } else if (event.type === "comment" && pkParam) {
          qc.invalidateQueries({ queryKey: ["comments", connectionId, schema, table, pkParam] });
        }
      }
    })();

    return () => controller.abort();
  }, [enabled, connection, connectionId, schema, table, pkParam, qc]);
}
