"use client";

import { useMemo, type CSSProperties } from "react";
import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { Lock, Plus, Search, X } from "lucide-react";
import { Breadcrumbs } from "@/components/breadcrumbs";
import type { ExploreView } from "@/lib/types";
import { blockViewLabel } from "@/lib/types/dashboard";
import { request } from "@/lib/request";
import { range } from "@/lib/utils";
import { tagChipStyle, tagColorFor } from "@/lib/data/tag-colors";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { DataSelect } from "@/components/ui/data-select";
import { TagsFilter } from "@/components/ui/tags-filter";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { createQuerySchema } from "@/hooks/query-schema";
import { useConfirm } from "@/hooks/alert";
import { useAuth, canManage } from "@/components/auth-context";
import { useExploreViews } from "@/components/hooks";
import { useConnectionNames } from "@/components/connections/hooks";
import { ViewPinButton } from "./view-pin-button";
import { filterViews, viewConnections, viewTags } from "./filter-views";

const useViewFilterParams = createQuerySchema({
  q: z.string().default(""),
  connection: z.string().default(""),
  tags: z.array(z.string()).default([]),
});

const ALL_CONNECTIONS = "__all__";
const ALL_CONNECTIONS_ITEM = { value: ALL_CONNECTIONS, label: "All connections" };

interface ViewCardProps {
  view: ExploreView;
  nameById: ReadonlyMap<string, string>;
  deletable: boolean;
  activeTags: string[];
  onToggleTag(tag: string): void;
  onDelete(view: ExploreView): void;
}

function ViewCard({ view, nameById, deletable, activeTags, onToggleTag, onDelete }: ViewCardProps) {
  const tagBorder = view.tags.length > 0 ? tagColorFor(view.tags).border : undefined;
  return (
    <div
      className="relative panel px-5 py-4 flex items-start justify-between gap-3 border-l-2 transition-shadow duration-200 ease-out hover:ring-1 hover:ring-(--card-tag)"
      style={{ "--card-tag": tagBorder ?? "var(--primary)", borderLeftColor: tagBorder ?? "var(--border)" } as CSSProperties}
    >
      <Link href={`/views/${view.id}`} aria-label={view.name} className="absolute inset-0 cursor-pointer" />
      <div className="min-w-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <span className="font-semibold text-[14px] truncate">{view.name}</span>
          {!view.shared && <Lock className="size-3 shrink-0 text-muted-foreground-faint" aria-label="Private" />}
        </div>
        <div className="text-[12px] mt-0.5 truncate text-muted-foreground">
          {blockViewLabel(view.spec.view)} · {view.connections.map((id) => nameById.get(id) ?? id).join(", ")}
        </div>
        {view.tags.length > 0 && (
          <div className="relative z-10 flex items-center gap-1 mt-1.5 flex-wrap">
            {view.tags.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={activeTags.includes(t)}
                className="tag cursor-pointer hover:opacity-80"
                style={{ ...tagChipStyle(t), fontSize: 10 }}
                onClick={(e) => {
                  e.preventDefault();
                  e.stopPropagation();
                  onToggleTag(t);
                }}
              >
                {t}
              </button>
            ))}
          </div>
        )}
      </div>
      <div className="relative z-10 flex items-center gap-1 shrink-0">
        <ViewPinButton view={view} variant="secondary" size="sm" />
        {deletable && (
          <Button variant="destructive" size="sm" aria-label={`Delete view "${view.name}"`} onClick={() => onDelete(view)}>
            <X className="size-3.5" />
          </Button>
        )}
      </div>
    </div>
  );
}

export function SavedViewsList() {
  const qc = useQueryClient();
  const { user, isAdmin } = useAuth();
  const { data: views, isLoading } = useExploreViews();
  const confirmDelete = useConfirm({ confirmLabel: "Delete view" });
  const [filters, setFilters] = useViewFilterParams();
  const visible = useMemo(() => filterViews(views ?? [], filters), [views, filters]);
  const connectionIds = useMemo(() => viewConnections(views ?? []), [views]);
  const nameById = useConnectionNames(connectionIds);
  const connectionItems = useMemo(
    () => [ALL_CONNECTIONS_ITEM, ...connectionIds.map((id) => ({ value: id, label: nameById.get(id) ?? id }))],
    [connectionIds, nameById],
  );
  const filtering = !!filters.q.trim() || !!filters.connection || filters.tags.length > 0;

  function toggleTag(tag: string) {
    setFilters({ tags: filters.tags.includes(tag) ? filters.tags.filter((t) => t !== tag) : [...filters.tags, tag] });
  }

  async function remove(view: ExploreView) {
    if (!(await confirmDelete(`Delete "${view.name}"?`, { description: "Dashboards that already use this query keep their panels." })))
      return;
    try {
      await request.del(`/api/explore/views/${view.id}`);
      useExploreViews.invalidate(qc);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Couldn't delete this view");
    }
  }

  return (
    <div>
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Views" }]} />
      <div className="flex items-center gap-2 flex-wrap mb-4">
        <InputGroup className="w-full sm:max-w-96">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput placeholder="Search views…" value={filters.q} onChange={(e) => setFilters({ q: e.target.value })} />
        </InputGroup>
        <DataSelect
          items={connectionItems}
          value={connectionItems.find((i) => i.value === filters.connection) ?? ALL_CONNECTIONS_ITEM}
          onChange={(item) => setFilters({ connection: !item || item.value === ALL_CONNECTIONS ? null : item.value })}
          className="w-56 bg-card dark:bg-input/30"
        />
        <Button size="sm" className="ml-auto" nativeButton={false} render={<Link href="/explore/sql" />}>
          <Plus className="size-3.5" /> New view
        </Button>
      </div>

      <TagsFilter tags={viewTags(views ?? [])} value={filters.tags} onChange={(next) => setFilters({ tags: next })} />

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {range(0, 4).map((i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((view) => (
            <ViewCard
              key={view.id}
              view={view}
              nameById={nameById}
              deletable={canManage(user, isAdmin, view.ownerId)}
              activeTags={filters.tags}
              onToggleTag={toggleTag}
              onDelete={remove}
            />
          ))}
        </div>
      )}

      {!isLoading && visible.length === 0 && (
        <div className="panel px-6 py-10 text-center text-[13px] text-muted-foreground">
          {filtering ? (
            <>
              No views match these filters.{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => setFilters({ q: null, connection: null, tags: null })}
              >
                Clear filters
              </button>
            </>
          ) : (
            "No views yet. Run a query in Explore or Ask AI, then hit Save."
          )}
        </div>
      )}
    </div>
  );
}
