"use client";

// The saved-queries library: every SavedQuery this user can see (shared +
// their own private ones), searchable and filterable by tag. A tab of
// Explore rather than a standalone page — it's the same "shared,
// editor-writable config for this feature" as the other tabs, and a
// cross-connection query has no per-table home to group under the way a
// SavedView does, so at real scale (hundreds of connections, hundreds of
// saved queries) a flat list stuffed into the History drawer stops being
// usable. The drawer only ever shows pinned favorites plus a link here.
import { useMemo, useState } from "react";
import Link from "next/link";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, Play, Pin, Trash2 } from "lucide-react";
import type { SavedQuery } from "@/lib/types";
import { useAuth } from "@/components/auth-context";
import { savedQueryHref } from "@/app/explore/ai/ai-tab";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Chip } from "@/components/ui/chip";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "@/components/ui/alert-dialog";

export default function ExploreSavedPage() {
  const { user, isAdmin } = useAuth();
  const qc = useQueryClient();
  const { data: queries, isLoading } = useQuery<SavedQuery[]>({
    queryKey: ["saved-queries"],
    queryFn: async () => (await fetch("/api/saved-queries")).json(),
  });

  const [search, setSearch] = useState("");
  const [activeTags, setActiveTags] = useState<string[]>([]);
  const [removing, setRemoving] = useState<SavedQuery | null>(null);

  const allTags = useMemo(() => [...new Set((queries ?? []).flatMap((q) => q.tags))].sort(), [queries]);

  const filtered = useMemo(() => {
    const s = search.trim().toLowerCase();
    return (queries ?? [])
      .filter((q) => activeTags.length === 0 || activeTags.every((t) => q.tags.includes(t)))
      .filter((q) => {
        if (!s) return true;
        return (
          q.name.toLowerCase().includes(s) ||
          q.sql.toLowerCase().includes(s) ||
          (q.nlPrompt ?? "").toLowerCase().includes(s) ||
          q.connections.some((c) => c.toLowerCase().includes(s))
        );
      });
  }, [queries, search, activeTags]);

  const pin = useMutation({
    mutationFn: async ({ id, pinned }: { id: string; pinned: boolean }) => {
      await fetch(`/api/saved-queries/${id}/pin`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ pinned }),
      });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["saved-queries"] }),
  });

  const remove = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/saved-queries/${id}`, { method: "DELETE" });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error ?? "Failed to delete");
      }
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ["saved-queries"] }),
  });

  const toggleTag = (tag: string) =>
    setActiveTags((prev) => (prev.includes(tag) ? prev.filter((t) => t !== tag) : [...prev, tag]));

  return (
    <div>
      <p className="text-[13px] mb-4" style={{ color: "var(--muted-foreground)" }}>
        Cross-connection queries saved from Explore — shared with everyone unless kept private.
      </p>

      <div className="flex flex-col gap-2.5 mb-4">
        <InputGroup className="max-w-md">
          <InputGroupAddon>
            <Search className="size-4" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Search by name, SQL, or connection…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </InputGroup>
        {allTags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {allTags.map((tag) => (
              <Chip key={tag} active={activeTags.includes(tag)} onClick={() => toggleTag(tag)}>
                {tag}
              </Chip>
            ))}
          </div>
        )}
      </div>

      {isLoading && (
        <div className="space-y-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      )}

      {!isLoading && filtered.length === 0 && (
        <div className="panel px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {queries?.length
            ? "No queries match your search."
            : "No saved queries yet — save one from the SQL or AI tab."}
        </div>
      )}

      {!isLoading && filtered.length > 0 && (
        <div className="space-y-2">
          {filtered.map((q) => {
            const canManage = q.ownerId === user?.id || isAdmin;
            return (
              <Card key={q.id} className="p-3 flex-row items-start gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="text-[13.5px] font-medium truncate">{q.name}</span>
                    <span className="tag" style={{ fontSize: 10 }}>
                      {q.target}
                    </span>
                    {!q.shared && (
                      <span className="tag" style={{ fontSize: 10 }}>
                        private
                      </span>
                    )}
                  </div>
                  {q.nlPrompt && (
                    <p
                      className="text-[12px] mt-0.5 truncate"
                      style={{ color: "var(--muted-foreground-faint)" }}
                      title={q.nlPrompt}
                    >
                      {q.nlPrompt}
                    </p>
                  )}
                  <div className="text-[11px] mt-1" style={{ color: "var(--muted-foreground-faint)" }}>
                    {q.connections.join(", ")}
                  </div>
                  {q.tags.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-1.5">
                      {q.tags.map((tag) => (
                        <span key={tag} className="tag" style={{ fontSize: 10 }}>
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <Button
                    variant="secondary"
                    size="sm"
                    aria-label={q.pinned ? "Unpin" : "Pin to sidebar"}
                    title={q.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
                    disabled={pin.isPending}
                    onClick={() => pin.mutate({ id: q.id, pinned: !q.pinned })}
                  >
                    <Pin className={q.pinned ? "size-3.5 fill-current" : "size-3.5"} />
                  </Button>
                  <Button
                    size="sm"
                    nativeButton={false}
                    render={<Link href={savedQueryHref(q)} />}
                    aria-label={`Run "${q.name}"`}
                  >
                    <Play className="size-3.5" />
                    Run
                  </Button>
                  {canManage && (
                    <Button
                      variant="destructive"
                      size="sm"
                      aria-label={`Delete "${q.name}"`}
                      onClick={() => setRemoving(q)}
                    >
                      <Trash2 className="size-3.5" />
                    </Button>
                  )}
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete "{removing?.name}"?</AlertDialogTitle>
            <AlertDialogDescription>This can't be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => {
                if (removing) remove.mutate(removing.id);
                setRemoving(null);
              }}
            >
              {remove.isPending ? "Deleting…" : "Delete"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
