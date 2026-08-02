"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Pin, Plus, Search, X } from "lucide-react";
import { Button } from "@/components/button";
import { Chip } from "@/components/ui/chip";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { useDebounced } from "@/hooks/use-debounced";
import { Skeleton } from "@/components/ui/skeleton";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import type { Dashboard } from "@/lib/types";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";

export default function DashboardsPage() {
  const qc = useQueryClient();
  const router = useRouter();
  // Search runs server-side against a bounded page — this list absorbed the
  // saved-query library, so it's what a fleet's whole page collection lands
  // in, and it can't be a flat unbounded fetch.
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const { data, isLoading } = useDashboards({ q: debouncedSearch });
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: async () => (await fetch("/api/dashboards/tags")).json(),
  });
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  // Tag narrowing is client-side over the fetched page, same trade-off as the
  // connections tab: it narrows what's shown, it doesn't reach past the limit.
  const visible = (data ?? []).filter((d) => tagFilter.every((t) => d.tags.includes(t)));
  const [removing, setRemoving] = useState<Dashboard | null>(null);

  // Creating lands straight on the new dashboard in edit mode (rename, add
  // panels there) instead of leaving an empty card in this list.
  const create = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/dashboards", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: "New dashboard" }),
      });
      if (!res.ok) throw new Error("Failed to create dashboard");
      return res.json() as Promise<Dashboard>;
    },
    onSuccess: (d) => {
      useDashboards.invalidate(qc);
      router.push(`/dashboards/${d.id}?edit=1`);
    },
  });

  const togglePin = async (d: Dashboard) => {
    // Optimistic — the sidebar reads the same cache, so the pin appears there
    // instantly; the server call just persists it. setQueriesData (plural)
    // matches by key *prefix*: the list is now keyed by search term and page
    // size too, so an exact-key write would silently miss every real entry.
    qc.setQueriesData<Dashboard[]>({ queryKey: useDashboards.key }, (old) =>
      old?.map((x) => (x.id === d.id ? { ...x, pinned: !d.pinned } : x)),
    );
    await fetch(`/api/dashboards/${d.id}/pin`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ pinned: !d.pinned }),
    });
    useDashboards.invalidate(qc);
  };

  const deleteDashboard = useMutation({
    mutationFn: async (id: string) => {
      const res = await fetch(`/api/dashboards/${id}`, { method: "DELETE" });
      if (!res.ok) throw new Error("Failed to delete dashboard");
    },
    onSuccess: () => useDashboards.invalidate(qc),
  });

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Dashboards" }]} />
      <div className="flex items-start justify-between mb-6">
        <div>
          <h1 className="text-xl font-semibold mb-1">Pages</h1>
          <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            Saved results and dashboards. A page can hold one block or a grid of them, each pulling from a different
            database — or several at once.
          </p>
        </div>
        {/* The async Button owns the spinner and the failure toast — before,
            a failed create threw into nothing and the page just sat there. */}
        <Button onClick={() => create.mutateAsync()}>
          <Plus className="size-3.5" />
          New page
        </Button>
      </div>

      <InputGroup className="mb-3 max-w-96">
        <InputGroupAddon align="inline-start">
          <Search className="size-3.5" />
        </InputGroupAddon>
        <InputGroupInput placeholder="Search pages…" value={search} onChange={(e) => setSearch(e.target.value)} />
      </InputGroup>

      {(allTags?.length ?? 0) > 0 && (
        <div className="flex items-center gap-2 flex-wrap mb-4">
          <span className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
            Filter by tag
          </span>
          {(allTags ?? []).map((tag) => {
            const active = tagFilter.includes(tag);
            return (
              <Chip
                key={tag}
                active={active}
                onClick={() => setTagFilter((f) => (active ? f.filter((t) => t !== tag) : [...f, tag]))}
              >
                {tag}
              </Chip>
            );
          })}
          {tagFilter.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setTagFilter([])}>
              Clear
            </Button>
          )}
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-2 gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3">
          {visible.map((d) => (
            // The action buttons must not be descendants of the Link: some
            // navigation tooling (this app's top-loading-bar included) detects
            // an in-flight navigation by walking a clicked element's ancestors
            // for an <a> tag, not by whether the click actually navigated —
            // preventDefault/stopPropagation on a nested button doesn't stop
            // that, and it starts a progress bar that never finishes since no
            // navigation follows. Structuring the Link as an absolutely
            // positioned sibling overlay (not a wrapper) keeps full native
            // anchor behavior — cmd/ctrl/middle-click to open in a new tab —
            // for the card itself, while the buttons sit outside it entirely.
            <div
              key={d.id}
              className="relative panel px-5 py-4 flex items-center justify-between transition-shadow hover:ring-2 hover:ring-[var(--primary)]"
            >
              <Link href={`/dashboards/${d.id}`} aria-label={d.name} className="absolute inset-0 cursor-pointer" />
              <div className="min-w-0">
                <div className="font-semibold text-[14px] truncate">{d.name}</div>
                <div className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                  {d.panels.length} panel{d.panels.length === 1 ? "" : "s"}
                  {d.refreshSeconds ? ` · refreshes every ${d.refreshSeconds}s` : ""}
                </div>
              </div>
              <div className="relative z-10 flex items-center gap-1 shrink-0">
                <Button
                  variant="secondary"
                  size="sm"
                  aria-label={d.pinned ? `Unpin "${d.name}" from sidebar` : `Pin "${d.name}" to sidebar`}
                  title={d.pinned ? "Unpin from sidebar" : "Pin to sidebar"}
                  onClick={() => togglePin(d)}
                >
                  <Pin className={d.pinned ? "size-3.5 fill-current" : "size-3.5"} />
                </Button>
                <Button
                  variant="destructive"
                  size="sm"
                  aria-label={`Delete dashboard "${d.name}"`}
                  onClick={() => setRemoving(d)}
                >
                  <X className="size-3.5" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      )}
      {!isLoading && data?.length === 0 && (
        <div className="panel px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          No dashboards yet. Create one here, or hit “Visualize” on any query result.
        </div>
      )}

      <AlertDialog open={!!removing} onOpenChange={(open) => !open && setRemoving(null)}>
        <AlertDialogContent size="sm">
          <AlertDialogHeader>
            <AlertDialogTitle>Delete &ldquo;{removing?.name}&rdquo;?</AlertDialogTitle>
            <AlertDialogDescription>
              This deletes the dashboard and all {removing?.panels.length ?? 0} of its panels. This can't be undone.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Cancel</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={deleteDashboard.isPending}
              onClick={() => {
                if (removing) deleteDashboard.mutate(removing.id);
                setRemoving(null);
              }}
            >
              {deleteDashboard.isPending ? "Deleting…" : "Delete dashboard"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
