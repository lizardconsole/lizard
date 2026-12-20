"use client";

import { usePermission } from "@/hooks/permission";
import { range } from "@/lib/utils";
import { pluralize } from "@/lib/pluralize";
import type { CreatedResponse } from "@/lib/types/route";
import { request } from "@/lib/request";
import { useEffect, useState, type CSSProperties } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { z } from "zod";
import { ChevronDown, Globe, Lock, Pin, Plus, Search, Sparkles, Upload, Users } from "lucide-react";
import {
  DASHBOARD_AUDIENCE_PRIVATE,
  DASHBOARD_AUDIENCE_PUBLIC,
  DASHBOARD_SORTS,
  DEFAULT_DASHBOARD_SORT,
  dashboardVisibility,
  type DashboardSort,
  type DashboardListFilter,
  type DashboardOwner,
  type DashboardTeamOption,
  type DashboardVisibility,
} from "@/lib/types";
import { DashboardCardMenu } from "./dashboard-card-menu";
import { Button } from "@/components/button";
import { Button as UiButton } from "@/components/ui/button";
import { ButtonGroup } from "@/components/ui/button-group";
import { TagsFilter } from "@/components/ui/tags-filter";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { createQuerySchema } from "@/hooks/query-schema";
import { useAction } from "@/hooks/action";
import { useDebounced } from "@/hooks/timer";
import { Skeleton } from "@/components/ui/skeleton";
import { Combobox, ComboboxContent, ComboboxEmpty, ComboboxInput, ComboboxItem, ComboboxList } from "@/components/ui/combobox";
import { useConfirm } from "@/hooks/alert";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem } from "@/components/ui/dropdown-menu";
import { useDashboards, useDashboardsFilterPref } from "@/components/charts/hooks";
import { ConnectionPicker } from "@/components/connections/connection-picker";
import { useConnection } from "@/components/connections/hooks";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { DataSelect } from "@/components/ui/data-select";
import { Pagination } from "@/components/pagination";
import { config } from "@/config/client";
import { tagColorFor, tagChipStyle } from "@/lib/data/tag-colors";
import { DashboardSaveDialog, type DashboardSaveDialogValues } from "./dashboard-save-dialog";

const useDashboardsParams = createQuerySchema({
  q: z.string().default(""),
  tags: z.array(z.string()).default([]),
  owner: z.string().default(""),
  audience: z.string().default(""),
  connection: z.string().default(""),
  sort: z.enum(DASHBOARD_SORTS).catch(DEFAULT_DASHBOARD_SORT),
  page: z.coerce.number().default(0),
});

const SORT_LABELS: Record<DashboardSort, string> = {
  newest: "Newest first",
  oldest: "Oldest first",
  name: "Name A–Z",
  name_desc: "Name Z–A",
};

const SORT_OPTIONS = DASHBOARD_SORTS.map((value) => ({ value, label: SORT_LABELS[value] }));

const SEARCH_DEBOUNCE_MS = 300;

interface AudienceOption {
  id: string;
  label: string;
  kind: DashboardVisibility;
}

const AUDIENCE_ICONS: Record<DashboardVisibility, typeof Globe> = {
  public: Globe,
  private: Lock,
  team: Users,
};

const FIXED_AUDIENCES: AudienceOption[] = [
  { id: DASHBOARD_AUDIENCE_PUBLIC, label: "Public", kind: "public" },
  { id: DASHBOARD_AUDIENCE_PRIVATE, label: "Private", kind: "private" },
];

function ownerLabel(owner: DashboardOwner): string {
  return owner.name ? `${owner.name} (${owner.email})` : owner.email;
}

export default function DashboardsPage() {
  const DEFAULT_PAGE_SIZE = config.DEFAULT_PAGE_SIZE;
  const qc = useQueryClient();
  const router = useRouter();
  const { canEdit } = usePermission();
  const [
    { q: search, tags: tagFilter, owner: ownerFilter, audience: audienceFilter, connection: connectionFilter, sort, page: pageParam },
    setParams,
  ] = useDashboardsParams({ debounce: 200 });
  const { connection: selectedConnection } = useConnection(connectionFilter || undefined);
  const page = Math.max(1, pageParam || 1);
  const pageIndex = page - 1;
  const handleSearchChange = (value: string) => setParams({ q: value, page: null });
  const [, setFilterPref] = useDashboardsFilterPref();
  const applyFilter = (next: DashboardListFilter) => {
    const owner = "owner" in next ? next.owner : ownerFilter;
    const audience = "audience" in next ? next.audience : audienceFilter;
    const connection = "connection" in next ? next.connection : connectionFilter;
    setParams({ owner: owner || null, audience: audience || null, connection: connection || null, page: null });
    setFilterPref({ ...(owner ? { owner } : {}), ...(audience ? { audience } : {}), ...(connection ? { connection } : {}) });
  };

  const debouncedSearch = useDebounced(search, SEARCH_DEBOUNCE_MS);

  const { data: dashboardsPage, isLoading } = useDashboards({
    q: debouncedSearch,
    tags: tagFilter,
    owner: ownerFilter,
    audience: audienceFilter,
    connection: connectionFilter,
    sort,
    limit: DEFAULT_PAGE_SIZE,
    offset: pageIndex * DEFAULT_PAGE_SIZE,
  });
  const { data: allTags } = useQuery<string[]>({
    queryKey: ["dashboard-tags"],
    queryFn: ({ signal }) => request<string[]>("/api/dashboards/tags", { signal }),
  });
  const { data: owners = [], isLoading: ownersLoading } = useQuery<DashboardOwner[]>({
    queryKey: [...useDashboards.key, "owners"],
    queryFn: ({ signal }) => request<DashboardOwner[]>("/api/dashboards/owners", { signal }),
  });
  const selectedOwner = owners.find((o) => o.id === ownerFilter) ?? null;
  const { data: teams = [] } = useQuery<DashboardTeamOption[]>({
    queryKey: [...useDashboards.key, "teams"],
    queryFn: ({ signal }) => request<DashboardTeamOption[]>("/api/dashboards/teams", { signal }),
  });
  const audiences: AudienceOption[] = [...FIXED_AUDIENCES, ...teams.map((t) => ({ id: t.id, label: t.label, kind: "team" as const }))];
  const selectedAudience = audiences.find((a) => a.id === audienceFilter) ?? null;
  const visible = dashboardsPage?.rows ?? [];
  const total = dashboardsPage?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));
  const confirmDelete = useConfirm({ confirmLabel: "Delete dashboard" });
  const [creating, setCreating] = useState(false);

  const handleCreateDashboard = async (values: DashboardSaveDialogValues) => {
    const dashboard = await request.post<CreatedResponse>("/api/dashboards", values);
    useDashboards.invalidate(qc);
    router.push(`/dashboards/${dashboard.id}?edit=true`);
  };

  const deleteDashboard = useAction((id: string) => request.del(`/api/dashboards/${id}`));

  useEffect(() => {
    if (dashboardsPage && total > 0 && visible.length === 0 && page > pageCount) setParams({ page: pageCount });
  }, [dashboardsPage, total, visible.length, page, pageCount, setParams]);

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Dashboards" }]} />
      <div className="flex items-center justify-between gap-3 mb-4">
        <h1 className="text-xl font-semibold">Dashboards</h1>
        {canEdit && (
          <ButtonGroup>
            <Button size="sm" onClick={() => setCreating(true)}>
              <Plus className="size-3.5" />
              New dashboard
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger render={<UiButton size="icon-sm" aria-label="More ways to add" title="More ways to add" />}>
                <ChevronDown className="size-3.5" />
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                {config.features.ai && (
                  <DropdownMenuItem render={<Link href="/dashboards/generate" />}>
                    <Sparkles className="size-3.5" /> Generate with AI
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem render={<Link href="/dashboards/import" />}>
                  <Upload className="size-3.5" /> Import dashboard
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </ButtonGroup>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
          <InputGroup className="w-full sm:w-96">
            <InputGroupAddon align="inline-start">
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput placeholder="Search dashboards…" value={search} onChange={(e) => handleSearchChange(e.target.value)} />
          </InputGroup>
          {owners.length > 1 && (
            <Combobox<DashboardOwner>
              items={owners}
              value={selectedOwner}
              isItemEqualToValue={(a, b) => a.id === b.id}
              onValueChange={(owner) => applyFilter({ owner: owner?.id ?? "" })}
              itemToStringLabel={(owner) => owner.name ?? owner.email}
              filter={(owner, query) => ownerLabel(owner).toLowerCase().includes(query.trim().toLowerCase())}
              autoHighlight
            >
              <ComboboxInput placeholder={ownersLoading ? "Loading…" : "All creators"} className="w-full bg-card sm:w-64" showClear />
              <ComboboxContent>
                <ComboboxEmpty>No matching creators</ComboboxEmpty>
                <ComboboxList>
                  {(owner: DashboardOwner) => (
                    <ComboboxItem key={owner.id} value={owner}>
                      <span className="flex min-w-0 flex-col">
                        <span className="truncate">{owner.name ?? owner.email}</span>
                        {owner.name && <span className="truncate text-[11px] text-muted-foreground">{owner.email}</span>}
                      </span>
                    </ComboboxItem>
                  )}
                </ComboboxList>
              </ComboboxContent>
            </Combobox>
          )}
          <Combobox<AudienceOption>
            items={audiences}
            value={selectedAudience}
            isItemEqualToValue={(a, b) => a.id === b.id}
            onValueChange={(audience) => applyFilter({ audience: audience?.id ?? "" })}
            itemToStringLabel={(audience) => audience.label}
            filter={(audience, query) => audience.label.toLowerCase().includes(query.trim().toLowerCase())}
            autoHighlight
          >
            <ComboboxInput placeholder="Everyone" className="w-full bg-card sm:w-48" showClear />
            <ComboboxContent>
              <ComboboxEmpty>No matching teams</ComboboxEmpty>
              <ComboboxList>
                {(audience: AudienceOption) => {
                  const Icon = AUDIENCE_ICONS[audience.kind];
                  return (
                    <ComboboxItem key={audience.id} value={audience}>
                      <Icon className="size-3.5 shrink-0 text-muted-foreground" />
                      <span className="truncate">{audience.label}</span>
                    </ComboboxItem>
                  );
                }}
              </ComboboxList>
            </ComboboxContent>
          </Combobox>
          <ConnectionPicker
            value={selectedConnection}
            onChange={(c) => applyFilter({ connection: c?.id ?? "" })}
            placeholder="Any connection"
            clearable
            className="h-8 w-full bg-card sm:w-56"
          />
        </div>
        <div className="flex items-center gap-2 sm:ml-auto">
          <span className="text-xs text-muted-foreground whitespace-nowrap">Sort by</span>
          <DataSelect
            items={SORT_OPTIONS}
            value={SORT_OPTIONS.find((o) => o.value === sort) ?? null}
            onChange={(o) => setParams({ sort: o && o.value !== DEFAULT_DASHBOARD_SORT ? o.value : null, page: null })}
            size="sm"
            className="w-36 bg-card"
          />
        </div>
      </div>

      <TagsFilter tags={allTags ?? []} value={tagFilter} onChange={(next) => setParams({ tags: next, page: null })} />

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {range(0, 4).map((i) => (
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
                    {d.pinned && <Pin className="size-3 shrink-0 fill-current text-primary" aria-label="Pinned to sidebar" />}
                    {dashboardVisibility(d) === "private" && (
                      <Lock className="size-3 shrink-0 text-muted-foreground-faint" aria-label="Private" />
                    )}
                    {dashboardVisibility(d) === "team" && (
                      <Users className="size-3 shrink-0 text-muted-foreground-faint" aria-label="Team" />
                    )}
                  </div>
                  <div className="text-[12px] mt-0.5 text-muted-foreground">
                    {pluralize(d.panelCount, "panel")}
                    {` · created ${new Date(d.createdAt).toLocaleDateString(undefined, { dateStyle: "medium" })}`}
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
                <div className="relative z-10 flex flex-col items-end justify-between gap-2 self-stretch shrink-0 max-w-[45%]">
                  <div className="-mr-2 -mt-1">
                    <DashboardCardMenu
                      dashboard={d}
                      onDelete={async () => {
                        if (
                          !(await confirmDelete(`Delete "${d.name}"?`, {
                            description: `This deletes the dashboard and all ${d.panelCount} of its panels. This can't be undone.`,
                          }))
                        )
                          return;
                        try {
                          await deleteDashboard(d.id);
                        } catch (e) {
                          toast.error(e instanceof Error ? e.message : `Couldn't delete "${d.name}"`);
                        }
                        useDashboards.invalidate(qc);
                      }}
                    />
                  </div>
                  {(d.ownerName || d.ownerEmail) && (
                    <Tooltip>
                      <TooltipTrigger
                        delay={150}
                        render={
                          <button
                            type="button"
                            className="max-w-full truncate text-[11.5px] cursor-pointer hover:underline underline-offset-2 text-muted-foreground"
                            onClick={() => applyFilter({ owner: d.ownerId })}
                          />
                        }
                      >
                        {d.ownerName ?? d.ownerEmail}
                      </TooltipTrigger>
                      {d.ownerName && d.ownerEmail && <TooltipContent>{d.ownerEmail}</TooltipContent>}
                    </Tooltip>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {!isLoading && total > DEFAULT_PAGE_SIZE && (
        <div className="flex flex-wrap items-center justify-between gap-3 px-1 py-3">
          <p className="text-[12.5px] text-muted-foreground-faint">
            Showing {pageIndex * DEFAULT_PAGE_SIZE + 1}–{pageIndex * DEFAULT_PAGE_SIZE + visible.length} of {total} dashboards
          </p>
          <Pagination page={page} total={pageCount} onChange={(p) => setParams({ page: p })} />
        </div>
      )}

      {!isLoading && visible.length === 0 && (
        <div className="panel px-6 py-10 text-center text-[13px] text-muted-foreground">
          {search.trim() || tagFilter.length > 0 || ownerFilter || audienceFilter || connectionFilter ? (
            <>
              No dashboards match this search.{" "}
              <button
                type="button"
                className="underline underline-offset-2"
                onClick={() => {
                  setParams({ q: null, tags: null, owner: null, audience: null, connection: null, page: null });
                  setFilterPref({});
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
        submitLabel="Create"
        onSubmit={handleCreateDashboard}
      />
    </div>
  );
}
