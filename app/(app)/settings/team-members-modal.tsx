"use client";

// Dedicated modal for a team's roster, with an explicit Save — see
// access-grants-editor.tsx's comment for why this isn't a live-updating
// inline panel any more.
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
import { UserCombobox, type UserOption } from "@/app/(app)/settings/user-combobox";
import { request } from "@/lib/api-client";

type TeamMemberRole = "reader" | "editor" | "manager";

// Purple for manager (elevated — can manage the roster/grants), success
// green for editor (can write the team's connections, per their own
// Access grant), muted for the read-only default — so the role reads at a
// glance instead of requiring the dropdown text to be read carefully.
// Colored text rather than a Badge: the select trigger is already its own
// pill-shaped chip, and a badge nested inside it just doubled up the chrome.
const ROLE_OPTIONS: { value: TeamMemberRole; label: React.ReactNode }[] = [
  {
    value: "reader",
    label: <span style={{ color: "var(--muted-foreground)" }}>Reader</span>,
  },
  {
    value: "editor",
    label: (
      <span className="font-medium" style={{ color: "var(--success)" }}>
        Editor
      </span>
    ),
  },
  {
    value: "manager",
    label: (
      <span className="font-medium" style={{ color: "var(--primary)" }}>
        Manager
      </span>
    ),
  },
];

// Deliberately narrower than lib/auth/store.ts's own TeamMember (which
// extends the full User: role/disabled/createdAt too) — not a stand-in for
// it. Adding someone here only ever has UserCombobox's picker-shaped result
// to work with (id/email/name, no role/disabled/createdAt), so this type
// can't honestly claim those fields either. Named differently on purpose:
// same name, different shape, would silently invite mixing the two up.
export interface TeamMemberDraft {
  id: string;
  email: string;
  name: string | null;
  teamRole: TeamMemberRole;
}

export function TeamMembersModal({
  open,
  onOpenChange,
  teamId,
  members,
  invalidateQueryKey,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  teamId: string;
  members: TeamMemberDraft[];
  invalidateQueryKey: unknown[];
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<TeamMemberDraft[]>(members);
  const [search, setSearch] = useState("");

  useEffect(() => {
    if (open) {
      setDraft(members);
      setSearch("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(members);

  // Client-side, over the already-loaded roster — a team's member list is
  // bounded (unlike the Users tab's global search), so this just narrows
  // what's rendered rather than issuing a new request.
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!term) return draft;
    return draft.filter((m) => (m.name || "").toLowerCase().includes(term) || m.email.toLowerCase().includes(term));
  }, [draft, search]);

  // Doubles as the picker's exclusion set and addMember's dedupe, so neither
  // re-scans the draft.
  const memberIds = useMemo(() => new Set(draft.map((m) => m.id)), [draft]);

  const addMember = (u: UserOption) => {
    if (memberIds.has(u.id)) return;
    setDraft((d) => [...d, { id: u.id, email: u.email, name: u.name, teamRole: "reader" }]);
  };
  const removeMember = (id: string) => setDraft((d) => d.filter((m) => m.id !== id));
  const setRole = (id: string, teamRole: TeamMemberRole) =>
    setDraft((d) => d.map((m) => (m.id === id ? { ...m, teamRole } : m)));

  // Sequential, not Promise.all: the server rejects demoting/removing a
  // team's last manager, so a same-save "swap the manager" (promote X,
  // demote Y) has to land the promotion before any other role change is
  // evaluated — parallel requests would race against each other's
  // not-yet-committed effect on the manager count.
  const save = async () => {
    const byId = new Map(members.map((m) => [m.id, m]));
    const draftIds = new Set(draft.map((m) => m.id));
    const additions = draft.filter((m) => !byId.has(m.id));
    const removals = members.filter((m) => !draftIds.has(m.id));
    const roleChanges = draft.filter((m) => byId.has(m.id) && byId.get(m.id)!.teamRole !== m.teamRole);
    const promotions = roleChanges.filter((m) => m.teamRole === "manager");
    const otherRoleChanges = roleChanges.filter((m) => m.teamRole !== "manager");

    for (const m of additions) {
      await request.post(`/api/teams/${teamId}/members`, { userId: m.id });
      // POST always adds at the "reader" default — anything else needs a
      // follow-up PATCH.
      if (m.teamRole !== "reader") {
        await request.patch(`/api/teams/${teamId}/members`, { userId: m.id, role: m.teamRole });
      }
    }
    for (const m of promotions) {
      await request.patch(`/api/teams/${teamId}/members`, { userId: m.id, role: "manager" });
    }
    for (const m of otherRoleChanges) {
      await request.patch(`/api/teams/${teamId}/members`, { userId: m.id, role: m.teamRole });
    }
    for (const m of removals) {
      await request.del(`/api/teams/${teamId}/members?userId=${encodeURIComponent(m.id)}`);
    }

    qc.invalidateQueries({ queryKey: invalidateQueryKey });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage members</DialogTitle>
          <DialogDescription>Managers can edit this roster and the team&apos;s connection grants.</DialogDescription>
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
                  placeholder="Search members…"
                />
              </InputGroup>
            </div>
          )}
          {draft.length === 0 ? (
            <p
              className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
              style={{ color: "var(--muted-foreground-faint)" }}
            >
              No members yet.
            </p>
          ) : visible.length === 0 ? (
            <p
              className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
              style={{ color: "var(--muted-foreground-faint)" }}
            >
              No members match &quot;{search}&quot;.
            </p>
          ) : (
            <ul className="divide-y rounded-lg border">
              {visible.map((m) => (
                <li key={m.id} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3 text-[13px]">
                  <span className="min-w-0 flex-1 truncate">
                    {m.name || m.email}
                    {m.name && <span style={{ color: "var(--muted-foreground-faint)" }}> ({m.email})</span>}
                  </span>
                  <DataSelect
                    items={ROLE_OPTIONS}
                    value={ROLE_OPTIONS.find((o) => o.value === m.teamRole) ?? null}
                    onChange={(o) => o && setRole(m.id, o.value)}
                    getValue={(o) => o.value}
                    getLabel={(o) => o.label}
                    size="sm"
                    className="w-auto"
                  />
                  <Button
                    variant="ghost"
                    size="icon-xs"
                    aria-label={`Remove ${m.name || m.email}`}
                    title="Remove from team"
                    onClick={() => removeMember(m.id)}
                  >
                    <X className="size-3.5" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
          <UserCombobox
            value={null}
            onChange={(u) => u && addMember(u)}
            placeholder="Add a member…"
            className="w-full"
            excludeIds={memberIds}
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
