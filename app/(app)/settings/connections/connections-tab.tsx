"use client";

import { cn, range } from "@/lib/utils";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { z } from "zod";
import { Check, Lock, Search, TriangleAlert, Loader2 } from "lucide-react";
import type { ConnectionRow } from "../connection-form-state";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { useAuth } from "@/components/auth-context";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { EngineFilter, engineParamSchema } from "@/components/connections/engine-filter";
import { invalidateConnections, useConnectionTeams } from "@/components/connections/hooks";
import { TeamFilter, teamParamSchema } from "@/components/connections/team-filter";
import { TeamBadges } from "@/components/connections/team-badges";
import type { ConnectionTeam } from "@/lib/types";
import { useConnectionSchemas } from "@/components/browse/hooks";
import { useConnectionTags, useConnections } from "../hooks";
import { createQuerySchema } from "@/hooks/query-schema";
import { TagsFilter } from "@/components/ui/tags-filter";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Pagination } from "@/components/pagination";
import { config } from "@/config/client";
import { request } from "@/lib/request";
import { tagChipStyle } from "@/lib/data/tag-colors";

const TYPING_DEBOUNCE_MS = 200;

import { useInView } from "@/hooks/in-view";

const useConnectionsParams = createQuerySchema({
  q: z.string().default(""),
  tags: z.array(z.string()).default([]),
  engine: engineParamSchema,
  team: teamParamSchema,
  page: z.coerce.number().default(0),
});

export interface ConnectionStatus {
  read: string | null;
  write: string | null;
}

interface UseConnectionStatusOptions {
  enabled?: boolean;
}

interface StatusBadgeProps {
  role: "read" | "write";
  error: string | null;
}

export interface ConnectionStatusBadgesProps {
  id: string;
  hasWrite: boolean;
  enabled?: boolean;
}

export interface ConnectionStatusFailureProps {
  id: string;
  enabled?: boolean;
}

interface ConnectionParamPatch {
  q?: string;
  tags?: string[];
  team?: string | null;
  page?: number | null;
}

interface ConnectionCardProps {
  connection: ConnectionRow;
  teams: ConnectionTeam[] | undefined;
  tagFilter: string[];
  setParams(patch: ConnectionParamPatch): void;
  onToggleDisabled(id: string, disabled: boolean): void;
  isToggling: boolean;
  isAdmin: boolean;
}

interface ToggleDisabledVariables {
  id: string;
  disabled: boolean;
}

export function useConnectionStatus(id: string, options: UseConnectionStatusOptions = {}) {
  const { enabled = true } = options;
  return useQuery<ConnectionStatus>({
    queryKey: ["connection-status", id],
    queryFn: async ({ signal }) => {
      try {
        return await request<ConnectionStatus>(`/api/connections/${id}/status`, { signal });
      } catch (err) {
        if (signal.aborted) throw err;
        return { read: "unreachable", write: null };
      }
    },
    enabled,
    staleTime: 30 * 60 * 1000,
  });
}

function StatusBadge({ role, error }: StatusBadgeProps) {
  return error === null ? (
    <Badge variant="secondary" className="shrink-0 text-success">
      <Check /> {role}
    </Badge>
  ) : (
    <Badge variant="destructive" className="pointer-events-auto shrink-0" title={error}>
      <TriangleAlert /> {role} failed
    </Badge>
  );
}

export function ConnectionStatusBadges({ id, hasWrite, enabled = true }: ConnectionStatusBadgesProps) {
  const { data, isLoading } = useConnectionStatus(id, { enabled });
  if (!enabled || isLoading || !data) {
    return (
      <Badge variant="secondary" className="shrink-0 animate-pulse gap-1.5" aria-label="Checking connection status">
        <Loader2 className="size-3 animate-spin" /> checking…
      </Badge>
    );
  }
  return (
    <>
      <StatusBadge role="read" error={data.read} />
      {hasWrite && <StatusBadge role="write" error={data.write} />}
    </>
  );
}

export function ConnectionStatusFailure({ id, enabled = true }: ConnectionStatusFailureProps) {
  const { data } = useConnectionStatus(id, { enabled });
  const failure = data ? (data.read ?? data.write) : null;
  if (!failure) return null;
  return <p className="text-[11.5px] mt-1.5 line-clamp-2 text-destructive">{failure}</p>;
}

function ConnectionCard({ connection: c, teams, tagFilter, setParams, onToggleDisabled, isToggling, isAdmin }: ConnectionCardProps) {
  const [ref, inView] = useInView<HTMLDivElement>({ margin: "200px" });
  const openable = isAdmin || c.managed;

  return (
    <Card
      ref={ref}
      className={cn(
        "group relative h-full px-5 gap-3",
        isAdmin ? "pt-4 pb-11" : "py-4",
        openable && "transition-shadow duration-200 ease-out hover:ring-1 hover:ring-primary",
      )}
    >
      {openable && <Link href={`/settings/connections/${c.id}`} aria-label={c.label} className="absolute inset-0" />}
      <div className="pointer-events-none relative flex items-start gap-3">
        <div className="shrink-0 grid place-items-center size-10 rounded-lg border border-border bg-muted">
          <EngineIcon engine={c.engine} className="size-6" />
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-semibold text-[14px] shrink-0">{c.label}</span>
            {c.label !== c.name && <span className="text-[12px] code shrink-0 text-muted-foreground-faint">{c.name}</span>}
            <div className="flex items-center gap-2 flex-wrap">
              <Badge variant="secondary" className="shrink-0">
                {ENGINE_LABELS[c.engine]}
              </Badge>
              {c.disabled ? (
                <Badge variant="destructive" className="shrink-0">
                  disabled
                </Badge>
              ) : (
                <ConnectionStatusBadges id={c.id} hasWrite={c.hasWrite} enabled={inView} />
              )}
              {!c.hasWrite && (
                <Badge variant="secondary" className="shrink-0">
                  read-only
                </Badge>
              )}
              {c.ssl && (
                <Badge variant="secondary" className="shrink-0">
                  <Lock /> SSL
                </Badge>
              )}
            </div>
          </div>
          <p className="text-[12.5px] mt-1 code truncate text-muted-foreground">
            {c.host}:{c.port}/{c.database}
          </p>
          {c.tags?.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin">
              {c.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="pointer-events-auto shrink-0 cursor-pointer hover:opacity-80"
                  style={tagChipStyle(tag)}
                  onClick={(e) => {
                    e.preventDefault();
                    const next = tagFilter.includes(tag) ? tagFilter.filter((t) => t !== tag) : [...tagFilter, tag];
                    setParams({ tags: next, page: null });
                  }}
                >
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          <div className="mt-1.5">
            <TeamBadges teams={teams} onTeamClick={(team) => setParams({ team, page: null })} />
          </div>
          {!c.disabled && <ConnectionStatusFailure id={c.id} enabled={inView} />}
        </div>
      </div>
      {isAdmin && (
        <label className="absolute right-4 bottom-3 z-10 flex items-center gap-2 text-[13px] select-none cursor-pointer text-muted-foreground">
          <Switch size="sm" checked={!c.disabled} disabled={isToggling} onCheckedChange={(checked) => onToggleDisabled(c.id, !checked)} />
          {c.disabled ? "Disabled" : "Enabled"}
        </label>
      )}
    </Card>
  );
}

export function ConnectionsTab() {
  const qc = useQueryClient();
  const { isAdmin } = useAuth();

  const [{ q: search, tags: tagFilter, engine, team, page: pageParam }, setParams] = useConnectionsParams({
    debounce: TYPING_DEBOUNCE_MS,
  });
  const page = Math.max(1, pageParam || 1);
  const pageIndex = page - 1;
  const handleSearchChange = (value: string) => setParams({ q: value, page: null });

  const { data: connectionsPage, isLoading } = useConnections({
    q: search,
    tags: tagFilter,
    engine,
    team,
    limit: config.DEFAULT_PAGE_SIZE,
    offset: pageIndex * config.DEFAULT_PAGE_SIZE,
  });
  const connections = connectionsPage?.rows;
  const teamsByConnection = useConnectionTeams((connections ?? []).map((c) => c.id));
  const total = connectionsPage?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / config.DEFAULT_PAGE_SIZE));

  const allTags = useConnectionTags();
  const visible = connections;

  const toggleDisabled = useMutation({
    mutationFn: ({ id, disabled }: ToggleDisabledVariables) => request.patch(`/api/settings/connections/${id}`, { disabled }),
    onSuccess: () => {
      useConnections.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
    },
  });

  return (
    <div>
      <h2 className="text-lg font-semibold">Connections</h2>
      <p className="text-[13px] mb-6 text-muted-foreground">
        Register each microservice&apos;s database (Postgres, MySQL, or MongoDB). Paste a connection URI or fill the fields, test it, then
        Lizard introspects every schema and makes the whole fleet browsable, editable, and queryable.
      </p>

      <div className="flex flex-wrap items-center gap-3 mb-4">
        <InputGroup className="max-w-96">
          <InputGroupAddon align="inline-start">
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            placeholder="Search connections by name or database…"
            value={search}
            onChange={(e) => handleSearchChange(e.target.value)}
          />
        </InputGroup>
        <TeamFilter value={team} onChange={(next) => setParams({ team: next, page: null })} />
        <EngineFilter value={engine} onChange={(next) => setParams({ engine: next, page: null })} />
        {isAdmin && (
          <Button className="ml-auto" nativeButton={false} render={<Link href="/settings/connections/create" />}>
            + Add connection
          </Button>
        )}
      </div>

      <TagsFilter tags={allTags} value={tagFilter} onChange={(next) => setParams({ tags: next, page: null })} />

      {isLoading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3" aria-hidden>
          {range(0, 6).map((i) => (
            <Card key={i} className="px-5 py-4 gap-3">
              <div className="flex items-center gap-3">
                <Skeleton className="size-10 shrink-0 rounded-lg" />
                <div className="flex-1 min-w-0">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-3 w-40 mt-2" />
                </div>
              </div>
              <Skeleton className="h-8 w-full" />
            </Card>
          ))}
        </div>
      ) : connections?.length === 0 && (search || engine || team || tagFilter.length > 0) ? (
        <p className="text-[13px] py-6 text-center text-muted-foreground">No connections match these filters.</p>
      ) : connections?.length === 0 ? (
        <Card className="px-6 py-10 text-center">
          <p className="text-[14px] mb-1">No connections yet</p>
          <p className="text-[13px] text-muted-foreground">Add your first database to get a browsable console in seconds.</p>
        </Card>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visible?.map((c) => (
            <ConnectionCard
              key={c.id}
              connection={c}
              teams={teamsByConnection[c.id]}
              tagFilter={tagFilter}
              setParams={setParams}
              onToggleDisabled={(id, disabled) => toggleDisabled.mutate({ id, disabled })}
              isToggling={toggleDisabled.isPending}
              isAdmin={isAdmin}
            />
          ))}
        </div>
      )}

      {!isLoading && total > config.DEFAULT_PAGE_SIZE && (
        <div className="flex items-center justify-between gap-3 px-1 py-2">
          <p className="text-[12.5px] text-muted-foreground-faint">
            Showing {pageIndex * config.DEFAULT_PAGE_SIZE + 1}–{pageIndex * config.DEFAULT_PAGE_SIZE + (connections?.length ?? 0)} of{" "}
            {total} connections
          </p>
          <Pagination page={page} total={pageCount} onChange={(p) => setParams({ page: p })} />
        </div>
      )}
    </div>
  );
}
