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
import { useQueryClient } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { ConnectionPicker, type ConnectionOption } from "@/components/connections/connection-picker";
import { request } from "@/lib/api-client";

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

export function AccessGrantsEditor({
  open,
  onOpenChange,
  basePath,
  grants,
  invalidateQueryKey,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  // e.g. `/api/teams/${teamId}/grants` — POSTs {connectionId, access} here,
  // access: null to remove.
  basePath: string;
  grants: Grant[];
  invalidateQueryKey: unknown[];
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Grant[]>(grants);
  const [search, setSearch] = useState("");

  // Re-seeds only when the dialog opens (not on every `grants` change while
  // it's open) — a background refetch mid-edit must not discard the draft.
  useEffect(() => {
    if (open) {
      setDraft(grants);
      setSearch("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(grants);

  // Client-side, over the already-loaded grant list — bounded per team, same
  // reasoning as TeamMembersModal's search.
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return draft;
    return draft.filter((g) => g.connectionName.toLowerCase().includes(term));
  }, [draft, search]);

  // Doubles as the picker's exclusion set and addGrant's dedupe check, so
  // neither re-scans the draft. Memoized on the draft rather than rebuilt per
  // render of the dialog.
  const grantedIds = useMemo(() => new Set(draft.map((g) => g.connectionId)), [draft]);

  const setAccess = (connectionId: string, access: Access) =>
    setDraft((d) => d.map((g) => (g.connectionId === connectionId ? { ...g, access } : g)));
  const removeGrant = (connectionId: string) => setDraft((d) => d.filter((g) => g.connectionId !== connectionId));
  const addGrant = (c: ConnectionOption) => {
    if (grantedIds.has(c.id)) return;
    setDraft((d) => [...d, { connectionId: c.id, connectionName: c.name, access: "read" }]);
  };

  const save = async () => {
    const byId = new Map(grants.map((g) => [g.connectionId, g]));
    const draftIds = new Set(draft.map((g) => g.connectionId));
    const upserts = draft.filter((g) => byId.get(g.connectionId)?.access !== g.access);
    const removals = grants.filter((g) => !draftIds.has(g.connectionId));
    await Promise.all([
      ...upserts.map((g) => request.post(basePath, { connectionId: g.connectionId, access: g.access })),
      ...removals.map((g) => request.post(basePath, { connectionId: g.connectionId, access: null })),
    ]);
    qc.invalidateQueries({ queryKey: invalidateQueryKey });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage connection access</DialogTitle>
          <DialogDescription>
            Sets a ceiling per connection for this team. Write still requires the member&apos;s own role to be
            editor or manager.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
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
              </InputGroup>
            </div>
          )}
          {draft.length === 0 ? (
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
            <ul className="divide-y rounded-lg border">
              {visible.map((g) => (
                <li key={g.connectionId} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3 text-[13px]">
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
          {/* clearable={false}: this picker only ever adds — it's rendered with
              value={null} on purpose, so DataSelect's leading "—" clear option
              would both be meaningless and (being the match for a null value)
              take over the trigger, hiding the placeholder that says what the
              control is for. Full width so the popup, which sizes to the
              anchor, has room for "name (engine/database)" instead of
              clipping it. excludeIds hides what's already in the list above:
              picking one of those was a silent no-op (addGrant dedupes), which
              read as the control being broken. */}
          <ConnectionPicker
            value={null}
            onChange={(c) => c && addGrant(c)}
            placeholder="Add a connection…"
            clearable={false}
            className="w-full"
            excludeIds={grantedIds}
          />
        </div>
        <DialogFooter>
          <Button variant="secondary" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <AsyncButton disabled={!dirty} onClick={save}>
            Save
          </AsyncButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
