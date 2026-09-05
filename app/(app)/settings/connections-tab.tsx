"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { Check, Lock, Search, TriangleAlert, Loader2 } from "lucide-react";
import { ConnectionForm, type ConnectionRow } from "./connection-form";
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
import { useConnections } from "./use-connections";
import { useConnectionTags } from "./use-connection-tags";
import { useDebounced } from "@/hooks/use-debounced";
import { ChipSelect } from "@/components/ui/chip-select";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { request } from "@/lib/request";
import { tagChipStyle } from "@/lib/data/tag-colors";

interface ConnectionStatus {
  read: string | null;
  write: string | null;
}

// Each connection probes its own health independently of the list, so a slow
// or unreachable database only delays its own badges. React Query dedupes by
// key, so the badge row and the failure line below share one request per
// connection, and the rows fetch in parallel with one another.
function useConnectionStatus(id: string) {
  return useQuery<ConnectionStatus>({
    queryKey: ["connection-status", id],
    queryFn: async () => {
      const res = await fetch(`/api/connections/${id}/status`);
      if (!res.ok) return { read: "unreachable", write: null };
      return res.json();
    },
    staleTime: 30_000,
  });
}

// `error === null` means the credential probe succeeded.
function StatusBadge({ role, error }: { role: "read" | "write"; error: string | null }) {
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

// Read/write status badges — a pulsing placeholder while the probe is in flight.
function ConnectionStatusBadges({ id, hasWrite }: { id: string; hasWrite: boolean }) {
  const { data, isLoading } = useConnectionStatus(id);
  if (isLoading || !data) {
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

// The actual probe failure text, once known. Hiding it in a tooltip withholds
// the one thing you need in order to fix it.
function ConnectionStatusFailure({ id }: { id: string }) {
  const { data } = useConnectionStatus(id);
  const failure = data ? (data.read ?? data.write) : null;
  if (!failure) return null;
  return (
    <p className="text-[11.5px] mt-1.5 line-clamp-2" style={{ color: "var(--destructive)" }}>
      {failure}
    </p>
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

  // Search runs server-side and the result is a bounded page — this page no
  // longer holds the whole registry, which at a database per microservice was
  // thousands of rows fetched to render a screenful.
  const [search, setSearch] = useState("");
  const debouncedSearch = useDebounced(search, 250);
  const { data: page, isLoading } = useConnections({ q: debouncedSearch });
  const connections = page?.rows;
  // Filter facets come from the server's tag index, not from the loaded
  // connections: a tag that currently matches nothing visible should still be
  // offered, otherwise the facet list flickers as you narrow.
  const allTags = useConnectionTags();
  const [tagFilter, setTagFilter] = useState<string[]>([]);
  // Tag narrowing stays client-side, over the page already fetched — combined
  // with a server-side page limit that means a tag can only narrow what's
  // shown, never reach past it. The count notice below keeps that honest.
  const visible = connections?.filter((c) => tagFilter.every((t) => c.tags?.includes(t)));
  const truncated = (page?.total ?? 0) > (connections?.length ?? 0);

  const deleteMutation = useMutation({
    mutationFn: (id: string) => request.del(`/api/settings/connections/${id}`),
    onSuccess: () => {
      useConnections.invalidate(qc);
      invalidateConnections(qc);
      useConnectionSchemas.invalidate(qc);
    },
  });

  const toggleDisabled = useMutation({
    mutationFn: ({ id, disabled }: { id: string; disabled: boolean }) =>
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
            onChange={(e) => setSearch(e.target.value)}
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

      {allTags.length > 0 && (
        <div className="flex items-center gap-2 mb-4">
          <span className="text-[12.5px] shrink-0" style={{ color: "var(--muted-foreground)" }}>
            Filter by tag
          </span>
          <ChipSelect
            multiple
            items={allTags}
            getKey={(t) => t}
            getTitle={(t, active) => (active ? `Stop filtering by ${t}` : `Filter to ${t}`)}
            value={tagFilter}
            onChange={setTagFilter}
            className="flex-1 min-w-0"
            scrollOnMobile
          />
          {tagFilter.length > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setTagFilter([])}>
              Clear
            </Button>
          )}
        </div>
      )}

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
        {visible?.map((c) => {
          return (
            <Card key={c.id} className="px-5 py-4 gap-3">
              <div className="flex items-center gap-3">
                <Link
                  href={`/browse/${c.name}`}
                  className="flex-1 min-w-0 flex items-center gap-3 rounded-md focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                >
                  <div
                    className="shrink-0 grid place-items-center size-10 rounded-lg border"
                    style={{ borderColor: "var(--border)", background: "var(--muted)" }}
                  >
                    <EngineIcon engine={c.engine} className="size-6" />
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="font-semibold text-[14px] shrink-0">{c.name}</span>
                      <div className="flex items-center gap-2 min-w-0 sm:flex-wrap max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin">
                        <Badge variant="secondary" className="shrink-0">
                          {ENGINE_LABELS[c.engine]}
                        </Badge>
                        {c.disabled ? (
                          <Badge variant="destructive" className="shrink-0">
                            disabled
                          </Badge>
                        ) : (
                          <ConnectionStatusBadges id={c.id} hasWrite={c.hasWrite} />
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
                    <div className="text-[12.5px] mt-1 code truncate" style={{ color: "var(--muted-foreground)" }}>
                      {c.host}:{c.port}/{c.database}
                    </div>
                    {c.tags?.length > 0 && (
                      <div className="flex items-center gap-1 flex-wrap mt-1.5 max-sm:flex-nowrap max-sm:overflow-x-auto max-sm:scrollbar-thin">
                        {c.tags.map((tag) => (
                          <Badge key={tag} variant="secondary" className="shrink-0" style={tagChipStyle(tag)}>
                            {tag}
                          </Badge>
                        ))}
                      </div>
                    )}
                    {!c.disabled && <ConnectionStatusFailure id={c.id} />}
                  </div>
                </Link>
              </div>
              <div className="flex items-center justify-between gap-3 flex-wrap pl-[52px]">
                <label
                  className="flex items-center gap-2 text-[13px] select-none cursor-pointer"
                  style={{ color: "var(--muted-foreground)" }}
                >
                  <Switch
                    size="sm"
                    checked={!c.disabled}
                    disabled={toggleDisabled.isPending}
                    onCheckedChange={(checked) => toggleDisabled.mutate({ id: c.id, disabled: !checked })}
                  />
                  {c.disabled ? "Disabled" : "Enabled"}
                </label>
                {isAdmin && (
                  <div className="flex justify-end gap-2 w-full sm:w-auto">
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setEditing(c);
                        setFormMode("edit");
                      }}
                    >
                      Edit
                    </Button>
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setEditing({
                          ...c,
                          name: `${c.name}-copy`,
                        });
                        setFormMode("create");
                      }}
                    >
                      Duplicate
                    </Button>
                    <Button
                      variant="destructive"
                      size="sm"
                      onClick={async () => {
                        if (!(await confirmRemove(`Remove "${c.name}"?`))) return;
                        deleteMutation.mutate(c.id);
                      }}
                    >
                      Remove
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
        {truncated && (
          <p className="text-[12.5px] px-1 py-2" style={{ color: "var(--muted-foreground-faint)" }}>
            Showing {connections?.length} of {page?.total} connections — search to narrow.
          </p>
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
        // ConnectionForm is always mounted (only its Dialog's `open` toggles
        // visibility), so its useState(initial ? ... : BLANK) only runs once
        // ever — without a key that changes per target, clicking "Edit" on a
        // different connection (or after Create) reused the same instance
        // and kept showing stale/blank form state instead of that row's data.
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
