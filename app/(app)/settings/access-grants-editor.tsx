"use client";

// Per-connection access editor, shared by anything that grants read/write on
// a set of connections to some other entity (today: teams). Parameterized by
// `basePath` rather than hardcoding who it's granting to.
//
// A dedicated modal with an explicit Save, not a live-updating inline panel:
// every click used to be its own round trip the instant you made it, which
// made "add three connections, actually I meant read not write on that one"
// three or four separate writes with no way to back out short of manually
// undoing each. A draft you can walk back before Save fixes that.
//
// Renders only the (bounded) set of connections already granted, and adds a
// new one via search — not by listing every connection in the registry and
// rendering a control per row. A fleet runs to hundreds/thousands of
// connections; the old "map over the whole list" shape only ever showed the
// first page of them (whatever useConnections' default limit happened to
// be) and made finding one to grant a scroll-and-hunt. Same pattern as
// MembersEditor's UserCombobox for the same reason.
import { useEffect, useMemo, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import {
  DialogRoot as Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { ConnectionPicker, type ConnectionOption } from "@/components/connections/connection-picker";
import { request } from "@/lib/request";

export type Access = "read" | "write";

export interface Grant {
  connectionId: string;
  connectionName: string;
  access: Access;
}

// Capitalized to match the role labels in team-members-modal.tsx — the two
// modals sit next to each other behind adjacent buttons on the same team row.
// This is a ceiling on top of each member's own role (see
// lib/auth/store.ts's canWrite): "Read" forces the connection read-only for
// everyone on the team, even a manager; "Read + write" only *allows*
// editor/manager members to write — a reader still can't, regardless.
const ACCESS_OPTIONS: { value: Access; label: string }[] = [
  { value: "read", label: "Read (read-only for everyone)" },
  { value: "write", label: "Read + write (editors/managers)" },
];

function sameGrants(a: Grant[], b: Grant[]): boolean {
  if (a.length !== b.length) return false;
  const accessById = new Map(b.map((g) => [g.connectionId, g.access]));
  return a.every((g) => accessById.get(g.connectionId) === g.access);
}

export interface ConnectionGrantsEditorProps {
  basePath: string;
  invalidateQueryKey: unknown[];
  open?: boolean;
  onSaved?: () => void;
  footer?: (state: { dirty: boolean; save: () => Promise<void> }) => React.ReactNode;
}

export function ConnectionGrantsEditor({
  basePath,
  invalidateQueryKey,
  open = true,
  onSaved,
  footer,
}: ConnectionGrantsEditorProps) {
  const qc = useQueryClient();

  const { data: grants, isLoading } = useQuery<Grant[]>({
    queryKey: [basePath],
    queryFn: ({ signal }) => request<Grant[]>(basePath, { signal }),
    enabled: open,
  });

  const [draft, setDraft] = useState<Grant[]>([]);
  const [search, setSearch] = useState("");

  const [seeded, setSeeded] = useState<Grant[] | null>(null);
  if (open && grants && seeded !== grants) {
    setSeeded(grants);
    setDraft(grants);
  }

  useEffect(() => {
    if (!open) {
      setSeeded(null);
      setSearch("");
    }
  }, [open]);

  const dirty = seeded !== null && !sameGrants(draft, seeded);

  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return draft;
    return draft.filter((g) => g.connectionName.toLowerCase().includes(term));
  }, [draft, search]);

  const grantedIds = useMemo(() => new Set(draft.map((g) => g.connectionId)), [draft]);

  const setAccess = (connectionId: string, access: Access) =>
    setDraft((d) => d.map((g) => (g.connectionId === connectionId ? { ...g, access } : g)));
  const removeGrant = (connectionId: string) => setDraft((d) => d.filter((g) => g.connectionId !== connectionId));
  const addGrant = (c: ConnectionOption) => {
    if (grantedIds.has(c.id)) return;
    setDraft((d) => [...d, { connectionId: c.id, connectionName: c.label, access: "read" }]);
  };

  const save = async () => {
    const byId = new Map((seeded ?? []).map((g) => [g.connectionId, g]));
    const draftIds = new Set(draft.map((g) => g.connectionId));
    const upserts = draft.filter((g) => byId.get(g.connectionId)?.access !== g.access);
    const removals = (seeded ?? []).filter((g) => !draftIds.has(g.connectionId));
    await Promise.all([
      ...upserts.map((g) => request.post(basePath, { connectionId: g.connectionId, access: g.access })),
      ...removals.map((g) => request.post(basePath, { connectionId: g.connectionId, access: null })),
    ]);
    qc.invalidateQueries({ queryKey: [basePath] });
    qc.invalidateQueries({ queryKey: invalidateQueryKey });
    setSeeded(draft);
    onSaved?.();
  };

  return (
    <>
      <div className="min-w-0 space-y-3">
        {draft.length > 0 && (
          <div className="flex justify-end">
            <InputGroup className="max-w-64">
              <InputGroupAddon>
                <Search className="size-3.5" />
              </InputGroupAddon>
              <InputGroupInput
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search connections…"
              />
              {search && (
                <InputGroupAddon align="inline-end">
                  <InputGroupButton aria-label="Clear search" title="Clear search" onClick={() => setSearch("")}>
                    <X className="size-3" />
                  </InputGroupButton>
                </InputGroupAddon>
              )}
            </InputGroup>
          </div>
        )}
        {isLoading ? (
          <p
            className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            Loading grants…
          </p>
        ) : draft.length === 0 ? (
          <p
            className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            No connections granted yet.
          </p>
        ) : visible.length === 0 ? (
          <p
            className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            No connections match &quot;{search}&quot;.
          </p>
        ) : (
          <ul className="scrollbar-thin max-h-[45vh] divide-y overflow-x-hidden overflow-y-auto rounded-lg border">
            {visible.map((g) => (
              <li key={g.connectionId} className="flex min-w-0 items-center gap-2 py-1.5 pr-1.5 pl-3 text-[13px]">
                <span className="min-w-0 flex-1 truncate">{g.connectionName}</span>
                <DataSelect
                  items={ACCESS_OPTIONS}
                  value={ACCESS_OPTIONS.find((o) => o.value === g.access) ?? null}
                  onChange={(o) => o && setAccess(g.connectionId, o.value)}
                  getValue={(o) => o.value}
                  getLabel={(o) => o.label}
                  size="sm"
                  className="w-auto"
                />
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={`Remove ${g.connectionName}`}
                  title="Remove this grant"
                  onClick={() => removeGrant(g.connectionId)}
                >
                  <X className="size-3.5" />
                </Button>
              </li>
            ))}
          </ul>
        )}

        <ConnectionPicker
          value={null}
          onChange={(c) => c && addGrant(c)}
          placeholder="Add a connection…"
          clearable={false}
          className="w-full"
          excludeIds={grantedIds}
        />
      </div>
      {footer ? (
        footer({ dirty, save })
      ) : (
        <div className="flex justify-end gap-2">
          <AsyncButton disabled={!dirty} onClick={save}>
            Save
          </AsyncButton>
        </div>
      )}
    </>
  );
}

export function AccessGrantsEditor({
  open,
  onOpenChange,
  basePath,
  invalidateQueryKey,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  basePath: string;
  invalidateQueryKey: unknown[];
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton
        className="scrollbar-thin max-h-[90vh] overflow-x-hidden overflow-y-auto sm:max-w-2xl"
      >
        <DialogHeader>
          <DialogTitle>Manage connection access</DialogTitle>
          <DialogDescription>
            Sets a ceiling per connection for this team. Write still requires the member&apos;s own role to be editor or
            manager.
          </DialogDescription>
        </DialogHeader>
        <ConnectionGrantsEditor
          basePath={basePath}
          invalidateQueryKey={invalidateQueryKey}
          open={open}
          onSaved={() => onOpenChange(false)}
          footer={({ dirty, save }) => (
            <DialogFooter>
              <Button variant="secondary" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <AsyncButton disabled={!dirty} onClick={save}>
                Save
              </AsyncButton>
            </DialogFooter>
          )}
        />
      </DialogContent>
    </Dialog>
  );
}
