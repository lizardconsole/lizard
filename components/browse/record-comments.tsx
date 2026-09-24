"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { request } from "@/lib/request";
import type { RecordComment } from "@/lib/types";
import { useAuth, canManage } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { X } from "lucide-react";

export function RecordComments({
  connectionId,
  schema,
  table,
  pk,
}: {
  connectionId: string;
  schema: string;
  table: string;
  pk: Record<string, unknown>;
}) {
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const [body, setBody] = useState("");
  const pkParam = JSON.stringify(pk);
  const key = ["comments", connectionId, schema, table, pkParam];

  const { data: comments } = useQuery<RecordComment[]>({
    queryKey: key,
    queryFn: () =>
      request<RecordComment[]>("/api/comments", {
        params: {
          connectionId,
          schema,
          table,
          pk: pkParam,
        },
      }),
    enabled: Object.keys(pk).length > 0,
  });

  const add = useMutation({
    mutationFn: async () => {
      await request.post("/api/comments", { connectionId, schema, table, pk, body });
    },
    onSuccess: () => {
      setBody("");
      qc.invalidateQueries({ queryKey: key });
    },
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      await request.del(`/api/comments/${id}`);
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: key }),
  });

  return (
    <div className="panel p-4 min-w-0">
      <div className="text-[13.5px] font-semibold mb-3">Comments{comments?.length ? ` (${comments.length})` : ""}</div>

      <div className="space-y-3 mb-3">
        {comments?.length === 0 && (
          <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
            No comments yet.
          </p>
        )}
        {comments?.map((c) => {
          const canDelete = canManage(user, isAdmin, c.authorId);
          return (
            <div key={c.id} className="text-[13px]">
              <div className="flex items-center gap-2 mb-0.5">
                <span className="font-medium">{c.authorName ?? "—"}</span>
                <span style={{ color: "var(--muted-foreground-faint)", fontSize: 11 }}>{c.createdAt}</span>
                {canDelete && (
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    className="ml-auto"
                    style={{ color: "var(--muted-foreground-faint)" }}
                    title="Delete comment"
                    onClick={() => remove.mutate(c.id)}
                  >
                    <X />
                  </Button>
                )}
              </div>
              <div className="whitespace-pre-wrap wrap-break-word">{c.body}</div>
            </div>
          );
        })}
      </div>

      <Textarea
        rows={2}
        placeholder="Add a comment… (⌘Enter to post)"
        value={body}
        onChange={(e) => setBody(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && body.trim() && !add.isPending) {
            e.preventDefault();
            add.mutate();
          }
        }}
      />
      <div className="mt-2 flex justify-end">
        <Button size="sm" disabled={!body.trim() || add.isPending} onClick={() => add.mutate()}>
          {add.isPending ? "Posting…" : "Comment"}
        </Button>
      </div>
    </div>
  );
}
