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
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { ConnectionsCombobox, type ConnectionOption } from "@/components/connections/connections-combobox";

export type Access = "read" | "write";

export interface Grant {
  connectionId: string;
  connectionName: string;
  access: Access;
}

const ACCESS_OPTIONS: { value: Access; label: string }[] = [
  { value: "read", label: "read" },
  { value: "write", label: "read + write" },
];

async function apiJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
}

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

  // Re-seeds only when the dialog opens (not on every `grants` change while
  // it's open) — a background refetch mid-edit must not discard the draft.
  useEffect(() => {
    if (open) setDraft(grants);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(grants);

  const setAccess = (connectionId: string, access: Access) =>
    setDraft((d) => d.map((g) => (g.connectionId === connectionId ? { ...g, access } : g)));
  const removeGrant = (connectionId: string) => setDraft((d) => d.filter((g) => g.connectionId !== connectionId));
  const addGrant = (c: ConnectionOption) => {
    if (draft.some((g) => g.connectionId === c.id)) return;
    setDraft((d) => [...d, { connectionId: c.id, connectionName: c.name, access: "read" }]);
  };

  const save = async () => {
    const byId = new Map(grants.map((g) => [g.connectionId, g]));
    const draftIds = new Set(draft.map((g) => g.connectionId));
    const upserts = draft.filter((g) => byId.get(g.connectionId)?.access !== g.access);
    const removals = grants.filter((g) => !draftIds.has(g.connectionId));
    await Promise.all([
      ...upserts.map((g) =>
        apiJson(basePath, { method: "POST", body: JSON.stringify({ connectionId: g.connectionId, access: g.access }) }),
      ),
      ...removals.map((g) =>
        apiJson(basePath, { method: "POST", body: JSON.stringify({ connectionId: g.connectionId, access: null }) }),
      ),
    ]);
    qc.invalidateQueries({ queryKey: invalidateQueryKey });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage connection access</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          {draft.length === 0 && (
            <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              No connections granted yet.
            </p>
          )}
          {draft.map((g) => (
            <div key={g.connectionId} className="flex items-center gap-2 text-[13px]">
              <span className="flex-1 truncate" style={{ color: "var(--muted-foreground)" }}>
                {g.connectionName}
              </span>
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
            </div>
          ))}
          <ConnectionsCombobox value={null} onChange={(c) => c && addGrant(c)} placeholder="Add a connection…" />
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
