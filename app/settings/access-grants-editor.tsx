"use client";

// Per-connection access editor, shared by anything that grants read/write on
// a set of connections to some other entity (today: teams). Parameterized by
// `basePath` rather than hardcoding who it's granting to.
//
// Renders only the (bounded) set of connections already granted, and adds a
// new one via search — not by listing every connection in the registry and
// rendering a control per row. A fleet runs to hundreds/thousands of
// connections; the old "map over the whole list" shape only ever showed the
// first page of them (whatever useConnections' default limit happened to
// be) and made finding one to grant a scroll-and-hunt. Same pattern as
// MembersEditor's UserCombobox for the same reason.
import { useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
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
  basePath,
  grants,
  invalidateQueryKey,
  onDone,
}: {
  // e.g. `/api/teams/${teamId}/grants` — POSTs {connectionId, access} here.
  basePath: string;
  grants: Grant[];
  invalidateQueryKey: unknown[];
  onDone: () => void;
}) {
  const qc = useQueryClient();
  const setGrant = async (connectionId: string, access: Access | null) => {
    await apiJson(basePath, { method: "POST", body: JSON.stringify({ connectionId, access }) });
    qc.invalidateQueries({ queryKey: invalidateQueryKey });
  };

  return (
    <div className="mt-2 space-y-1.5">
      {grants.length === 0 && (
        <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
          No connections granted yet.
        </p>
      )}
      {grants.map((g) => (
        <div key={g.connectionId} className="flex items-center gap-2 text-[13px]">
          <span className="flex-1 truncate" style={{ color: "var(--muted-foreground)" }}>
            {g.connectionName}
          </span>
          <DataSelect
            items={ACCESS_OPTIONS}
            value={ACCESS_OPTIONS.find((o) => o.value === g.access) ?? null}
            onChange={(o) => o && setGrant(g.connectionId, o.value)}
            getValue={(o) => o.value}
            getLabel={(o) => o.label}
            size="sm"
            className="w-auto"
          />
          <Button variant="secondary" size="sm" onClick={() => setGrant(g.connectionId, null)}>
            remove
          </Button>
        </div>
      ))}
      <ConnectionsCombobox
        value={null}
        onChange={(c: ConnectionOption | null) => c && setGrant(c.id, "read")}
        placeholder="Add a connection…"
      />
      <Button variant="secondary" size="sm" className="mt-1" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
