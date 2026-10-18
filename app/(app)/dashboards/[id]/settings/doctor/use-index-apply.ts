"use client";

import { useState } from "@/hooks/immer";
import { useSignal } from "@/hooks/signal";
import { INDEX_APPLY_BATCH_SIZE } from "@/lib/ai/index-coverage";
import { isAbortError } from "@/lib/errors";
import { request } from "@/lib/request";
import type { IndexApplyEvent, IndexSuggestion } from "@/lib/types";

const APPLY_URL = "/api/ai/index-doctor/apply";

export type IndexApplyStatus =
  | { status: "queued" }
  | { status: "applying" }
  | { status: "applied"; durationMs: number }
  | { status: "skipped"; reason: string }
  | { status: "failed"; message: string };

export interface IndexApplyState {
  running: boolean;
  finished: boolean;
  statuses: Record<string, IndexApplyStatus>;
  error: string | null;
}

export interface ApplyIndexesOptions {
  connection: string;
  concurrent: boolean;
  suggestions: IndexSuggestion[];
}

const IDLE: IndexApplyState = { running: false, finished: false, statuses: {}, error: null };

function statusFor(event: IndexApplyEvent): IndexApplyStatus | null {
  switch (event.type) {
    case "applying":
      return { status: "applying" };
    case "applied":
      return { status: "applied", durationMs: event.durationMs };
    case "skipped":
      return { status: "skipped", reason: event.reason };
    case "failed":
      return { status: "failed", message: event.message };
    default:
      return null;
  }
}

export function useIndexApply() {
  const [state, update] = useState<IndexApplyState>(IDLE);
  const applySignal = useSignal();

  async function apply({ connection, concurrent, suggestions }: ApplyIndexesOptions) {
    const signal = applySignal();
    update((draft) => {
      Object.assign(draft, IDLE, {
        running: true,
        statuses: Object.fromEntries(suggestions.map((s) => [s.name, { status: "queued" }])),
      });
    });
    const indexes = suggestions.map(({ schema, table, columns }) => ({ schema, table, columns }));
    let failed = false;
    try {
      for (let start = 0; start < indexes.length && !failed && !signal.aborted; start += INDEX_APPLY_BATCH_SIZE) {
        const batch = indexes.slice(start, start + INDEX_APPLY_BATCH_SIZE);
        for await (const event of request.sse.post<IndexApplyEvent>(APPLY_URL, { connection, concurrent, indexes: batch }, { signal })) {
          if (event.type === "error") failed = true;
          update((draft) => {
            if (event.type === "error") draft.error = event.message;
            const next = statusFor(event);
            if (next && "name" in event) draft.statuses[event.name] = next;
          });
        }
      }
    } catch (e) {
      if (!isAbortError(e)) {
        update((draft) => {
          draft.error = e instanceof Error ? e.message : String(e);
        });
      }
    } finally {
      update((draft) => {
        draft.running = false;
        draft.finished = true;
      });
    }
  }

  return { state, apply, cancel: applySignal.abort };
}
