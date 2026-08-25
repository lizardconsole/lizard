"use client";

import { request } from "@/lib/api-client";
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ChevronDown, Lock, Plus, Search, Sparkles, Upload, Users, X } from "lucide-react";
import { DashboardPinButton } from "@/components/charts/dashboard-pin-button";
import { Button } from "@/components/button";
import { Button as UiButton } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { ChipSelect } from "@/components/ui/chip-select";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { useDebounced } from "@/hooks/use-debounced";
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
import { feature } from "@/components/feature-flags";
import { useDashboards } from "@/components/charts/use-dashboards";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { DashboardSaveDialog, type DashboardSaveDialogValues } from "./dashboard-save-dialog";
import { ImportDashboardDialog } from "./import-dashboard-dialog";
import { GenerateDashboardModal } from "./generate-dashboard-modal";

export default function DashboardsPage() {
  const qc = useQueryClient();
  const router = useRouter();
  const { user, isAdmin, isEditor } = useAuth();
  // Search runs server-side against a bounded page — this list absorbed the
  // saved-query library, so it's what a fleet's whole page collection lands
  // in, and it can't be a flat unbounded fetch.
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const { data, isLoading } = useDashboards({ q: debouncedSearch });
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: ({ signal }) => request<string[]>("/api/dashboards/tags", { signal }),
  });
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  // Tag narrowing is client-side over the fetched page, same trade-off as the
  // connections tab: it narrows what's shown, it doesn't reach past the limit.
  const visible = (data ?? []).filter((d) => tagFilter.every((t) => d.tags.includes(t)));
  const confirmDelete = useConfirm({ confirmLabel: "Delete dashboard" });
  const [creating, setCreating] = useState(false);
  const [importingDash, setImportingDash] = useState(false);
  const [generating, setGenerating] = useState(false);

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
        <InputGroup className="max-w-96">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Search dashboards…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </InputGroup>
        {isEditor && (
          <ButtonGroup>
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
                {feature("ai") && (
                  <DropdownMenuItem onClick={() => setGenerating(true)}>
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

      {(allTags?.length ?? 0) > 0 && (
        <div className="flex items-center gap-2 mb-4">
          <span className="text-[12.5px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
            Filter by tag
          </span>
          <ChipSelect
            multiple
            items={allTags ?? []}
            getKey={(t) => t}
            value={tagFilter}
            onChange={setTagFilter}
            className="flex-1"
          />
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
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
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
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="font-semibold text-[14px] truncate">{d.name}</span>
                  {/* Private is the exception, so only it gets a marker —
                      badging the shared majority would be noise. Team-shared
                      isn't private, so it gets its own icon rather than the
                      lock — otherwise it'd read as more restricted than it is. */}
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
                  <div className="flex items-center gap-1 mt-1.5 flex-wrap">
                    {d.tags.map((t) => (
                      <span key={t} className="tag" style={{ fontSize: 10 }}>
                        {t}
                      </span>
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
          ))}
        </div>
      )}
      {/* Tests `visible`, not `data`: a tag filter that excludes everything
          left the grid blank with no explanation, because the old check only
          looked at what the server returned. The two cases also read
          differently — "you have none" is a prompt to create one, "none
          match" is a prompt to widen the filter. */}
      {!isLoading && visible.length === 0 && (
        <div className="panel px-6 py-10 text-center text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          {search.trim() || tagFilter.length > 0 ? (
            <>
              No dashboards match this search.{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => {
                  setSearch("");
                  setTagFilter([]);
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

      {generating && (
        <GenerateDashboardModal
          onClose={() => setGenerating(false)}
          onCreated={(dashboardId) => {
            useDashboards.invalidate(qc);
            setGenerating(false);
            router.push(`/dashboards/${dashboardId}?edit=true`);
          }}
        />
      )}
    </div>
  );
}
