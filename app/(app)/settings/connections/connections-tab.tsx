"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { z } from "zod";
import { Check, Lock, Search, TriangleAlert, Loader2 } from "lucide-react";
import { ConnectionForm, type ConnectionRow } from "../connection-form";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Switch } from "@/components/ui/switch";
import { Skeleton } from "@/components/ui/skeleton";
import { useConfirm } from "@/hooks/alert";
import { useAuth } from "@/components/auth-context";
import { EngineIcon, ENGINE_LABELS } from "@/components/engine-icon";
import { invalidateConnections } from "@/components/connections/use-connections";
import { useConnectionSchemas } from "@/components/browse/use-connection-schemas";
import { useConnections } from "../use-connections";
import { useConnectionTags } from "../use-connection-tags";
import { createQuerySchema } from "@/hooks/use-query-schema";
import { TagFilterBar } from "@/components/ui/tag-filter-bar";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { Pagination } from "@/components/pagination";
import { config } from "@/config/client";
import { request } from "@/lib/request";
import { tagChipStyle } from "@/lib/data/tag-colors";

const TYPING_DEBOUNCE_MS = 250;

import { useInView } from "@/hooks/use-in-view";

const useConnectionsParams = createQuerySchema({
  q: z.string().default(""),
  tags: z.array(z.string()).default([]),
  page: z.coerce.number().default(0),
});

interface ConnectionStatus {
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

interface ConnectionStatusBadgesProps {
  id: string;
  hasWrite: boolean;
  enabled?: boolean;
}

interface ConnectionStatusFailureProps {
  id: string;
  enabled?: boolean;
}

interface ConnectionParamPatch {
  q?: string;
  tags?: string[];
  page?: number | null;
}

interface ConnectionCardProps {
  connection: ConnectionRow;
  tagFilter: string[];
  setParams: (patch: ConnectionParamPatch) => void;
  isAdmin: boolean;
  onEdit: (c: ConnectionRow) => void;
  onDuplicate: (c: ConnectionRow) => void;
  onRemove: (c: ConnectionRow) => void;
  onToggleDisabled: (id: string, disabled: boolean) => void;
  isToggling: boolean;
}

interface ToggleDisabledVariables {
  id: string;
  disabled: boolean;
}

function useConnectionStatus(id: string, options: UseConnectionStatusOptions = {}) {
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
    <Badge variant="destructive" className="shrink-0" title={error}>
      <TriangleAlert /> {role} failed
    </Badge>
  );
}

function ConnectionStatusBadges({ id, hasWrite, enabled = true }: ConnectionStatusBadgesProps) {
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

function ConnectionStatusFailure({ id, enabled = true }: ConnectionStatusFailureProps) {
  const { data } = useConnectionStatus(id, { enabled });
  const failure = data ? (data.read ?? data.write) : null;
  if (!failure) return null;
  return (
    <p className="text-[11.5px] mt-1.5 line-clamp-2" style={{ color: "var(--destructive)" }}>
      {failure}
    </p>
  );
}

function ConnectionCard({
  connection: c,
  tagFilter,
  setParams,
  isAdmin,
  onEdit,
  onDuplicate,
  onRemove,
  onToggleDisabled,
  isToggling,
}: ConnectionCardProps) {
  const [ref, inView] = useInView<HTMLDivElement>({ rootMargin: "200px" });

  return (
    <Card ref={ref} className="px-5 py-4 gap-3">
      <div className="flex items-start gap-3">
        <Link
          href={`/browse/${c.name}`}
          className="shrink-0 grid place-items-center size-10 rounded-lg border focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
          style={{ borderColor: "var(--border)", background: "var(--muted)" }}
        >
          <EngineIcon engine={c.engine} className="size-6" />
        </Link>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <Link
              href={`/browse/${c.name}`}
              className="font-semibold text-[14px] shrink-0 hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50 rounded-xs"
            >
              {c.label}
            </Link>
            {c.label !== c.name && (
              <span className="text-[12px] code shrink-0" style={{ color: "var(--muted-foreground-faint)" }}>
                {c.name}
              </span>
            )}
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
          <Link
            href={`/browse/${c.name}`}
            className="text-[12.5px] mt-1 code truncate block hover:underline"
            style={{ color: "var(--muted-foreground)" }}
          >
            {c.host}:{c.port}/{c.database}
          </Link>
          {c.tags?.length > 0 && (
            <div className="flex items-center gap-1 flex-wrap mt-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin">
              {c.tags.map((tag) => (
                <Badge
                  key={tag}
                  variant="secondary"
                  className="shrink-0 cursor-pointer hover:opacity-80"
                  style={tagChipStyle(tag)}
                  onClick={() => {
                    const next = tagFilter.includes(tag) ? tagFilter.filter((t) => t !== tag) : [...tagFilter, tag];
                    setParams({ tags: next, page: null });
                  }}
                >
                  {tag}
                </Badge>
              ))}
            </div>
          )}
          {!c.disabled && <ConnectionStatusFailure id={c.id} enabled={inView} />}
        </div>
      </div>
      <div className="flex items-center justify-between gap-3 flex-wrap pl-[52px]">
        <label
          className="flex items-center gap-2 text-[13px] select-none cursor-pointer"
          style={{ color: "var(--muted-foreground)" }}
        >
          <Switch
            size="sm"
            checked={!c.disabled}
            disabled={isToggling}
            onCheckedChange={(checked) => onToggleDisabled(c.id, !checked)}
          />
          {c.disabled ? "Disabled" : "Enabled"}
        </label>
        {isAdmin && (
          <div className="flex justify-end gap-2 w-full sm:w-auto">
            <Button variant="secondary" size="sm" onClick={() => onEdit(c)}>
              Edit
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onDuplicate(c)}>
              Duplicate
            </Button>
            <Button variant="destructive" size="sm" onClick={() => onRemove(c)}>
              Remove
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

export function ConnectionsTab() {
  const qc = useQueryClient();
  const { isAdmin } = useAuth();
  const [formMode, setFormMode] = useState<"create" | "edit" | null>(null);
  const [editing, setEditing] = useState<ConnectionRow | null>(null);
  const confirmRemove = useConfirm({
    description:
      "Lizard forgets this connection and the customizations saved against it. The database itself is never touched.",
    confirmLabel: "Remove connection",
  });

  const [{ q: search, tags: tagFilter, page: pageParam }, setParams] = useConnectionsParams(TYPING_DEBOUNCE_MS);
  const page = Math.max(1, pageParam || 1);
  const pageIndex = page - 1;
  const handleSearchChange = (value: string) => setParams({ q: value, page: null });

  const { data: connectionsPage, isLoading } = useConnections({
    q: search,
    tags: tagFilter,
    limit: config.DEFAULT_PAGE_SIZE,
    offset: pageIndex * config.DEFAULT_PAGE_SIZE,
  });
  const connections = connectionsPage?.rows;
  const total = connectionsPage?.total ?? 0;
  const pageCount = Math.max(1, Math.ceil(total / config.DEFAULT_PAGE_SIZE));

  const allTags = useConnectionTags();
  const visible = connections;

  const deleteMutation = useMutation({
    mutationFn: (id: string) => request.del(`/api/settings/connections/${id}`),
    onSuccess: () => {
      useConnections.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
    },
  });

  const toggleDisabled = useMutation({
    mutationFn: ({ id, disabled }: ToggleDisabledVariables) =>
      request.patch(`/api/settings/connections/${id}`, { disabled }),
    onSuccess: () => {
      useConnections.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
    },
  });

  return (
    <div>
      <h2 className="text-lg font-semibold">Connections</h2>
      <p className="text-[13px] mb-6" style={{ color: "var(--muted-foreground)" }}>
        Register each microservice&apos;s database (Postgres, MySQL, or MongoDB). Paste a connection URI or fill the
        fields, test it, then Lizard introspects every schema and makes the whole fleet browsable, editable, and
        queryable.
      </p>

      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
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
        {isAdmin && (
          <Button
            onClick={() => {
              setEditing(null);
              setFormMode("create");
            }}
          >
            + Add connection
          </Button>
        )}
      </div>

      <TagFilterBar tags={allTags} value={tagFilter} onChange={(next) => setParams({ tags: next, page: null })} />

      {isLoading && (
        <div className="space-y-3" aria-hidden>
          {Array.from({ length: 3 }, (_, i) => (
            <Card key={i} className="px-5 py-4 flex-row items-center gap-3">
              <Skeleton className="size-10 shrink-0 rounded-lg" />
              <div className="flex-1">
                <div className="flex items-center gap-2">
                  <Skeleton className="h-4 w-28" />
                  <Skeleton className="h-5 w-24 rounded-4xl" />
                  <Skeleton className="h-5 w-20 rounded-4xl" />
                </div>
                <Skeleton className="h-3 w-56 mt-2" />
              </div>
              <Skeleton className="h-8 w-14 shrink-0" />
              <Skeleton className="h-8 w-20 shrink-0" />
            </Card>
          ))}
        </div>
      )}

      <div className="space-y-3">
        {visible?.map((c) => (
          <ConnectionCard
            key={c.id}
            connection={c}
            tagFilter={tagFilter}
            setParams={setParams}
            isAdmin={isAdmin}
            onEdit={(conn) => {
              setEditing(conn);
              setFormMode("edit");
            }}
            onDuplicate={(conn) => {
              setEditing({
                ...conn,
                name: `${conn.name}-copy`,
              });
              setFormMode("create");
            }}
            onRemove={async (conn) => {
              if (!(await confirmRemove(`Remove "${conn.label}"?`))) return;
              deleteMutation.mutate(conn.id);
            }}
            onToggleDisabled={(id, disabled) => toggleDisabled.mutate({ id, disabled })}
            isToggling={toggleDisabled.isPending}
          />
        ))}
        {!isLoading && total > config.DEFAULT_PAGE_SIZE && (
          <div className="flex items-center justify-between gap-3 px-1 py-2">
            <p className="text-[12.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Showing {pageIndex * config.DEFAULT_PAGE_SIZE + 1}–
              {pageIndex * config.DEFAULT_PAGE_SIZE + (connections?.length ?? 0)} of {total} connections
            </p>
            <Pagination page={page} total={pageCount} onChange={(p) => setParams({ page: p })} />
          </div>
        )}
        {connections?.length === 0 && (
          <Card className="px-6 py-10 text-center">
            <p className="text-[14px] mb-1">No connections yet</p>
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              Add your first database to get a browsable console in seconds.
            </p>
          </Card>
        )}
      </div>

      <ConnectionForm
        key={editing?.id ?? formMode}
        mode={formMode}
        initial={editing ?? undefined}
        onClose={() => {
          setFormMode(null);
          setEditing(null);
        }}
      />
    </div>
  );
}
