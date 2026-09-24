"use client";

import { useQuery, type QueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { RecordComment } from "@/lib/types";

export interface CommentsParams {
  connectionId: string;
  schema: string;
  table: string;
  pk: Record<string, unknown>;
}

export function commentsKey({ connectionId, schema, table, pk }: CommentsParams) {
  return ["comments", connectionId, schema, table, JSON.stringify(pk)] as const;
}

export function fetchComments(
  params: CommentsParams,
  { signal }: { signal: AbortSignal },
): Promise<RecordComment[]> {
  const { connectionId, schema, table, pk } = params;
  return request<RecordComment[]>("/api/comments", {
    params: { connectionId, schema, table, pk: JSON.stringify(pk) },
    signal,
  });
}

export function useComments(params: CommentsParams) {
  return useQuery({
    queryKey: commentsKey(params),
    queryFn: ({ signal }) => fetchComments(params, { signal }),
    enabled: Object.keys(params.pk).length > 0,
  });
}

useComments.invalidate = (qc: QueryClient, params: CommentsParams) =>
  qc.invalidateQueries({ queryKey: commentsKey(params) });
