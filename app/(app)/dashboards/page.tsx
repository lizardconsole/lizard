"use client";

import { request } from "@/lib/request";
import { useState, type CSSProperties } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Lock, Plus, Search, Sparkles, Upload, Users, X } from "lucide-react";
import { DashboardPinButton } from "@/components/charts/dashboard-pin-button";
import { Button } from "@/components/button";
import { Button as UiButton } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { TagFilterBar } from "@/components/ui/tag-filter-bar";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { useQueryParams } from "@/hooks/use-query-param";
import { useAction } from "@/hooks/use-action";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/alert";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { useAuth, canManage } from "@/components/auth-context";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Pagination } from "@/components/pagination";
import { config } from "@/config/client";
import { tagColorFor, tagChipStyle } from "@/lib/data/tag-colors";
import { DashboardSaveDialog, type DashboardSaveDialogValues } from "./dashboard-save-dialog";
import { ImportDashboardDialog } from "./import-dashboard-dialog";

const TYPING_DEBOUNCE_MS = 250;

export default function DashboardsPage() {
  const DEFAULT_PAGE_SIZE = config.DEFAULT_PAGE_SIZE;
  const qc = useQueryClient();
  const router = useRouter();
  const { user, isAdmin, isEditor } = useAuth();
  // Search, tags, and page all live in the query string — reloading, sharing
  // a link, or hitting back after opening a dashboard restores the same
  // slice of the list instead of resetting to page 1 with no filters.
  const [{ q: search, tags: tagFilter, page: pageParam }, setParams] = useQueryParams(
    ["q", "tags", "page"],
    TYPING_DEBOUNCE_MS,
    { tags: Array, page: Number },
  );
  const page = Math.max(1, pageParam || 1);
  const pageIndex = page - 1;
  const handleSearchChange = (value: string) => setParams({ q: value, page: null });

  const { data: dashboardsPage, isLoading } = useDashboards({
    q: search,
    limit: DEFAULT_PAGE_SIZE,
    offset: pageIndex * DEFAULT_PAGE_SIZE,
  });
  const dashboards = dashboardsPage?.rows;
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: ({ signal }) => request<string[]>("/api/dashboards/tags", { signal }),
  });
  // Tag narrowing is client-side over the fetched page, same trade-off as the
  // connections tab: it narrows what's shown within the current page, it
  // doesn't reach across pages.
  const visible = (dashboards ?? []).filter((d) => tagFilter.every((t) => d.tags.includes(t)));
  const total = dashboardsPage?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));
  const confirmDelete = useConfirm({ confirmLabel: "Delete dashboard" });
  const [creating, setCreating] = useState(false);
  const [importingDash, setImportingDash] = useState(false);

  const handleCreateDashboard = async (values: DashboardSaveDialogValues) => {
    const dashboard = await request.post<{ id: string }>("/api/dashboards", values);
    useDashboards.invalidate(qc);
    // Straight into edit mode: rename, add panels, there's nothing else
    // useful to do with a fresh dashboard than land in an empty list.
    router.push(`/dashboards/${dashboard.id}?edit=true`);
  };

  const deleteDashboard = useAction((id: string) => request.del(`/api/dashboards/${id}`));

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Dashboards" }]} />
      <div className="mb-6">
        <h1 className="text-xl font-semibold mb-1">Dashboards</h1>
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          A dashboard can hold a single saved result or a grid of panels, each pulling from a different database — or
          several at once.
        </p>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <InputGroup className="w-full sm:max-w-96">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Search dashboards…"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
          />
        </InputGroup>
        {isEditor && (
          <ButtonGroup className="ml-auto">
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-3.5" />
              New dashboard
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger
                render={<UiButton size="icon-sm" aria-label="More ways to add" title="More ways to add" />}
              >
                <ChevronDown className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {config.features.ai && (
                  <DropdownMenuItem render={<Link href="/dashboards/generate" />}>
                    <Sparkles className="size-3.5" /> Generate with AI
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => setImportingDash(true)}>
                  <Upload className="size-3.5" /> Import dashboard
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
        )}
      </div>

      <TagFilterBar tags={allTags ?? []} value={tagFilter} onChange={(next) => setParams({ tags: next, page: null })} />

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-16 rounded-lg" />
          ))}
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible.map((d) => {
            const tagBorder = d.tags.length > 0 ? tagColorFor(d.tags).border : undefined;
            return (
              <div
                key={d.id}
                className="relative panel px-5 py-4 flex items-start justify-between border-l-2 transition-shadow duration-200 ease-out hover:ring-1 hover:ring-(--card-tag)"
                style={
                  {
                    "--card-tag": tagBorder ?? "var(--primary)",
                    borderLeftColor: tagBorder ?? "var(--border)",
                  } as CSSProperties
                }
              >
                <Link href={`/dashboards/${d.id}`} aria-label={d.name} className="absolute inset-0 cursor-pointer" />
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span className="font-semibold text-[14px] truncate">{d.name}</span>

                    {!d.shared &&
                      (d.teamIds.length > 0 ? (
                        <Users
                          className="size-3 shrink-0"
                          style={{ color: "var(--muted-foreground-faint)" }}
                          aria-label="Shared with your team"
                        />
                      ) : (
                        <Lock
                          className="size-3 shrink-0"
                          style={{ color: "var(--muted-foreground-faint)" }}
                          aria-label="Private"
                        />
                      ))}
                  </div>
                  <div className="text-[12px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
                    {/* A one-panel dashboard is a saved result, not a grid —
                      "1 panel" describes the storage, not the thing. */}
                    {d.panelCount === 1 ? "Saved result" : `${d.panelCount} panels`}
                    {d.refreshSeconds ? ` · refreshes every ${d.refreshSeconds}s` : ""}
                  </div>
                  {d.tags.length > 0 && (
                    <div className="relative z-10 flex items-center gap-1 mt-1.5 flex-wrap">
                      {d.tags.map((t) => (
                        <button
                          key={t}
                          type="button"
                          className="tag cursor-pointer hover:opacity-80"
                          style={{ ...tagChipStyle(t), fontSize: 10 }}
                          onClick={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            const next = tagFilter.includes(t) ? tagFilter.filter((x) => x !== t) : [...tagFilter, t];
                            setParams({ tags: next, page: null });
                          }}
                        >
                          {t}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="relative z-10 flex items-center gap-1 shrink-0">
                  <DashboardPinButton dashboardId={d.id} dashboardName={d.name} pinned={!!d.pinned} />
                  {/* Deleting is owner-or-admin, not merely editor — the list
                    shows other people's dashboards too, and the route's
                    canAccessDashboard lets any editor through. */}
                  {canManage(user, isAdmin, d.ownerId) && (
                    <Button
                      variant="destructive"
                      size="sm"
                      aria-label={`Delete dashboard "${d.name}"`}
                      onClick={async () => {
                        if (
                          !(await confirmDelete(`Delete "${d.name}"?`, {
                            description: `This deletes the dashboard and all ${d.panelCount} of its panels. This can't be undone.`,
                          }))
                        )
                          return;
                        await deleteDashboard(d.id);
                        useDashboards.invalidate(qc);
                      }}
                    >
                      <X className="size-3.5" />
                    </Button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isLoading && total > DEFAULT_PAGE_SIZE && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-3">
          <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            Showing {pageIndex * DEFAULT_PAGE_SIZE + 1}–{pageIndex * DEFAULT_PAGE_SIZE + (dashboards?.length ?? 0)} of{" "}
            {total} dashboards
          </p>
          <Pagination page={page} pageCount={pageCount} onChange={(p) => setParams({ page: p })} />
        </div>
      )}

      {!isLoading && visible.length === 0 && (
        <div className="panel px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {search.trim() || tagFilter.length > 0 ? (
            <>
              No dashboards match this search.{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => {
                  setParams({ q: null, tags: null, page: null });
                }}
              >
                Clear filters
              </button>
            </>
          ) : (
            "No dashboards yet. Create one here, or save any result from Explore."
          )}
        </div>
      )}

      <DashboardSaveDialog
        open={creating}
        onOpenChange={setCreating}
        title="New dashboard"
        defaultName="New dashboard"
        defaultLayout="grid"
        submitLabel="Create"
        onSubmit={handleCreateDashboard}
      />

      <ImportDashboardDialog
        open={importingDash}
        onOpenChange={setImportingDash}
        onImported={(dashboardId) => {
          useDashboards.invalidate(qc);
          router.push(`/dashboards/${dashboardId}`);
        }}
      />
    </div>
  );
}
