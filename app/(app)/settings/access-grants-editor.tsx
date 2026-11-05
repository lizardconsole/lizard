"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Database, Plus, Search, X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ConnectionsPicker } from "@/components/connections/connections-picker";
import { useConnectionLookup } from "@/components/connections/use-connections";
import type { ValueOption } from "@/lib/types/options";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { useAsyncSubmit } from "@/hooks/async-submit";
import { useConfirm } from "@/hooks/alert";
import { EmptyState, FilterChip, ListFooter } from "./team-list-ui";
import { SEARCH_DEBOUNCE_MS, teamPageHref, useTeamPageParams } from "./team-page-params";

export type Access = "read" | "write";

export interface Grant {
  connectionId: string;
  connectionName: string;
  access: Access;
}

const ACCESS_NAME: Record<Access, string> = {
  read: "Read",
  write: "Read & write",
};

const ACCESS_COLOR: Record<Access, string> = {
  read: "var(--muted-foreground-faint)",
  write: "var(--success)",
};

const ACCESS_ORDER: Access[] = ["write", "read"];

const ACCESS_OPTIONS: ValueOption<Access, string>[] = ACCESS_ORDER.map((access) => ({ value: access, label: ACCESS_NAME[access] }));

export function grantsQueryKey(teamId: string): unknown[] {
  return ["teams", teamId, "grants"];
}

interface GrantActions {
  set(connectionId: string, access: Access | null): Promise<void>;
}

function useGrantActions(teamId: string, invalidateQueryKey: unknown[]): GrantActions {
  const qc = useQueryClient();
  return {
    async set(connectionId, access) {
      try {
        await request.post(`/api/teams/${teamId}/grants`, { connectionId, access });
      } finally {
        qc.invalidateQueries({ queryKey: grantsQueryKey(teamId) });
        qc.invalidateQueries({ queryKey: invalidateQueryKey });
      }
    },
  };
}

function errorMessage(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

interface GrantRowProps {
  grant: Grant;
  actions: GrantActions;
}

function GrantRow({ grant, actions }: GrantRowProps) {
  const [busy, setBusy] = useState(false);
  const confirmRemove = useConfirm({ confirmLabel: "Remove access" });

  async function changeAccess(access: Access) {
    if (access === grant.access) return;
    const previous = grant.access;
    setBusy(true);
    try {
      await actions.set(grant.connectionId, access);
      if (access === "write") {
        toast(`Granted write on ${grant.connectionName}`, {
          action: { label: "Undo", onClick: () => actions.set(grant.connectionId, previous).catch((e) => toast.error(errorMessage(e))) },
        });
      }
    } catch (e) {
      toast.error(errorMessage(e));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!(await confirmRemove(`Remove this team's access to ${grant.connectionName}?`))) return;
    setBusy(true);
    try {
      await actions.set(grant.connectionId, null);
    } catch (e) {
      toast.error(errorMessage(e));
      setBusy(false);
    }
  }

  return (
    <li className="group flex min-w-0 items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40">
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted">
        <Database className="size-3.5" style={{ color: "var(--muted-foreground)" }} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[13px] font-medium">{grant.connectionName}</span>
      <Tabs value={grant.access} onValueChange={(v) => changeAccess(v as Access)}>
        <TabsList size="sm">
          {ACCESS_ORDER.toReversed().map((access) => (
            <TabsTrigger key={access} value={access} disabled={busy}>
              {ACCESS_NAME[access]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
      <Button
        variant="ghost"
        size="icon-xs"
        className="shrink-0 transition-opacity sm:opacity-0 sm:group-hover:opacity-100 sm:focus-visible:opacity-100"
        aria-label={`Remove ${grant.connectionName}`}
        title="Remove access"
        disabled={busy}
        onClick={remove}
      >
        <X className="size-3.5" />
      </Button>
    </li>
  );
}

interface AddConnectionsDialogProps {
  open: boolean;
  grantedIds: Set<string>;
  createdName: string;
  createHref: string | null;
  actions: GrantActions;
  onClose(): void;
}

function AddConnectionsDialog({ open, grantedIds, createdName, createHref, actions, onClose }: AddConnectionsDialogProps) {
  const [names, setNames] = useState<string[]>([]);
  const [access, setAccess] = useState<Access>("read");
  const [seededFor, setSeededFor] = useState("");
  const { busy, error, setError, run } = useAsyncSubmit();
  const { byName, pending } = useConnectionLookup(names);
  const picked = names.flatMap((name) => {
    const c = byName.get(name);
    return c && !grantedIds.has(c.id) ? [c] : [];
  });
  const skipped = names.filter((name) => {
    const c = byName.get(name);
    return c && grantedIds.has(c.id);
  }).length;

  if (open && createdName && seededFor !== createdName) {
    setSeededFor(createdName);
    setNames((prev) => (prev.includes(createdName) ? prev : [...prev, createdName]));
  }

  function close() {
    setNames([]);
    setAccess("read");
    setSeededFor("");
    setError(null);
    onClose();
  }

  const submit = () =>
    run(async () => {
      for (const c of picked) await actions.set(c.id, access);
      close();
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Add connections"
      description="Pick what this team can reach and how."
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <AsyncButton disabled={busy || pending || picked.length === 0} onClick={submit}>
            {busy ? "Adding…" : picked.length > 1 ? `Add ${picked.length} connections` : "Add connection"}
          </AsyncButton>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label">Connections</label>
          <ConnectionsPicker value={names} onChange={setNames} max={Number.POSITIVE_INFINITY} className="w-full" />
          {skipped > 0 && (
            <p className="mt-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
              Connections this team already has are skipped.
            </p>
          )}
          {createHref && (
            <p className="mt-2 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              Not in the list?{" "}
              <Link href={createHref} className="font-medium hover:underline" style={{ color: "var(--primary)" }}>
                Create a new connection
              </Link>
            </p>
          )}
        </div>
        <div>
          <label className="label">Access</label>
          <DataSelect
            items={ACCESS_OPTIONS}
            value={ACCESS_OPTIONS.find((o) => o.value === access) ?? null}
            onChange={(o) => o && setAccess(o.value)}
            className="w-full"
          />
          <p className="mt-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            Writing also needs the member to be an editor or manager.
          </p>
        </div>
        {error && (
          <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export function useTeamGrants(teamId: string, enabled = true) {
  return useQuery<Grant[]>({
    queryKey: grantsQueryKey(teamId),
    queryFn: ({ signal }) => request<Grant[]>(`/api/teams/${teamId}/grants`, { signal }),
    enabled,
  });
}

export interface ConnectionGrantsEditorProps {
  teamId: string;
  invalidateQueryKey: unknown[];
}

export function ConnectionGrantsEditor({ teamId, invalidateQueryKey }: ConnectionGrantsEditorProps) {
  const { isAdmin } = useAuth();
  const { data: grants = [], isLoading } = useTeamGrants(teamId);
  const actions = useGrantActions(teamId, invalidateQueryKey);

  const pageSize = config.DEFAULT_PAGE_SIZE;
  const [{ q, page, access: accessFilter, grant: adding, created: createdName }, setParams] = useTeamPageParams();
  const [{ q: searchInput }, setSearchParams] = useTeamPageParams({ debounce: SEARCH_DEBOUNCE_MS });

  const grantedIds = useMemo(() => new Set(grants.map((g) => g.connectionId)), [grants]);
  const accessCounts = useMemo(() => {
    const counts: Record<Access, number> = { read: 0, write: 0 };
    for (const g of grants) counts[g.access]++;
    return counts;
  }, [grants]);

  const matched = useMemo(() => {
    const term = q.trim().toLowerCase();
    return grants
      .filter((g) => (!accessFilter || g.access === accessFilter) && (!term || g.connectionName.toLowerCase().includes(term)))
      .toSorted((a, b) => a.connectionName.localeCompare(b.connectionName));
  }, [grants, q, accessFilter]);
  const totalPages = Math.max(1, Math.ceil(matched.length / pageSize));
  const shown = matched.slice((page - 1) * pageSize, page * pageSize);

  const createHref = isAdmin
    ? `/settings/connections/create?redirect=${encodeURIComponent(teamPageHref(teamId, { tab: "connections", grant: "true" }))}`
    : null;

  return (
    <section className="flex min-w-0 flex-col">
      <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
        What this team can reach. Writing also needs the member to be an editor or manager.
      </p>

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <InputGroup className="sm:flex-1">
          <InputGroupAddon>
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            value={searchInput}
            onChange={(e) => setSearchParams({ q: e.target.value, page: null })}
            placeholder="Search connections…"
          />
          {searchInput && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton aria-label="Clear search" title="Clear search" onClick={() => setSearchParams({ q: null, page: null })}>
                <X className="size-3" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        <Button onClick={() => setParams({ grant: true })}>
          <Plus className="size-3.5" />
          Add connections
        </Button>
      </div>

      {grants.length > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <FilterChip label="All" count={grants.length} active={!accessFilter} onClick={() => setParams({ access: null, page: null })} />
          {ACCESS_ORDER.map((access) => (
            <FilterChip
              key={access}
              label={ACCESS_NAME[access]}
              count={accessCounts[access]}
              color={ACCESS_COLOR[access]}
              active={accessFilter === access}
              onClick={() => setParams({ access, page: null })}
            />
          ))}
        </div>
      )}

      <div className="mt-3">
        {isLoading ? (
          <div className="space-y-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : grants.length === 0 ? (
          <EmptyState>No connections yet, so members can&apos;t query anything.</EmptyState>
        ) : matched.length === 0 ? (
          <EmptyState>No connections match.</EmptyState>
        ) : (
          <ul className="divide-y overflow-hidden rounded-lg border">
            {shown.map((g) => (
              <GrantRow key={g.connectionId} grant={g} actions={actions} />
            ))}
          </ul>
        )}
        <ListFooter page={page} pageSize={pageSize} total={matched.length} totalPages={totalPages} onPage={(p) => setParams({ page: p })} />
      </div>

      <AddConnectionsDialog
        open={adding}
        grantedIds={grantedIds}
        createdName={createdName}
        createHref={createHref}
        actions={actions}
        onClose={() => setParams({ grant: null, created: null })}
      />
    </section>
  );
}
