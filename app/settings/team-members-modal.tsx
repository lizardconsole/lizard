"use client";

// Dedicated modal for a team's roster, with an explicit Save — see
// access-grants-editor.tsx's comment for why this isn't a live-updating
// inline panel any more.
import { useEffect, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { X } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from "@/components/ui/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { UserCombobox, type UserOption } from "@/app/settings/user-combobox";

type TeamMemberRole = "member" | "manager";

// Purple for manager (elevated — can manage the roster and grants), muted
// for the plain-member default — so the role reads at a glance instead of
// requiring the dropdown text to be read carefully. Colored text rather than
// a Badge: the select trigger is already its own pill-shaped chip, and a
// badge nested inside it just doubled up the chrome.
const ROLE_OPTIONS: { value: TeamMemberRole; label: React.ReactNode }[] = [
  {
    value: "member",
    label: <span style={{ color: "var(--muted-foreground)" }}>Member</span>,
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

export interface TeamMember {
  id: string;
  email: string;
  name: string | null;
  teamRole: TeamMemberRole;
}

async function apiJson(url: string, init?: RequestInit) {
  const res = await fetch(url, { headers: { "Content-Type": "application/json" }, ...init });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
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
  members: TeamMember[];
  invalidateQueryKey: unknown[];
}) {
  const qc = useQueryClient();
  const [draft, setDraft] = useState<TeamMember[]>(members);

  useEffect(() => {
    if (open) setDraft(members);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const dirty = JSON.stringify(draft) !== JSON.stringify(members);

  const addMember = (u: UserOption) => {
    if (draft.some((m) => m.id === u.id)) return;
    setDraft((d) => [...d, { id: u.id, email: u.email, name: u.name, teamRole: "member" }]);
  };
  const removeMember = (id: string) => setDraft((d) => d.filter((m) => m.id !== id));
  const setRole = (id: string, teamRole: TeamMemberRole) =>
    setDraft((d) => d.map((m) => (m.id === id ? { ...m, teamRole } : m)));

  // Sequential, not Promise.all: the server rejects demoting/removing a
  // team's last manager, so a same-save "swap the manager" (promote X,
  // demote Y) has to land the promotion before the demotion is evaluated —
  // parallel requests would race against each other's not-yet-committed
  // effect on the manager count.
  const save = async () => {
    const byId = new Map(members.map((m) => [m.id, m]));
    const draftIds = new Set(draft.map((m) => m.id));
    const additions = draft.filter((m) => !byId.has(m.id));
    const removals = members.filter((m) => !draftIds.has(m.id));
    const roleChanges = draft.filter((m) => byId.has(m.id) && byId.get(m.id)!.teamRole !== m.teamRole);
    const promotions = roleChanges.filter((m) => m.teamRole === "manager");
    const demotions = roleChanges.filter((m) => m.teamRole === "member");

    for (const m of additions) {
      await apiJson(`/api/teams/${teamId}/members`, { method: "POST", body: JSON.stringify({ userId: m.id }) });
      if (m.teamRole === "manager") {
        await apiJson(`/api/teams/${teamId}/members`, {
          method: "PATCH",
          body: JSON.stringify({ userId: m.id, role: "manager" }),
        });
      }
    }
    for (const m of promotions) {
      await apiJson(`/api/teams/${teamId}/members`, {
        method: "PATCH",
        body: JSON.stringify({ userId: m.id, role: "manager" }),
      });
    }
    for (const m of demotions) {
      await apiJson(`/api/teams/${teamId}/members`, {
        method: "PATCH",
        body: JSON.stringify({ userId: m.id, role: "member" }),
      });
    }
    for (const m of removals) {
      await apiJson(`/api/teams/${teamId}/members?userId=${encodeURIComponent(m.id)}`, { method: "DELETE" });
    }

    qc.invalidateQueries({ queryKey: invalidateQueryKey });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Manage members</DialogTitle>
        </DialogHeader>
        <div className="space-y-1.5">
          {draft.length === 0 && (
            <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
              No members yet.
            </p>
          )}
          {draft.map((m) => (
            <div key={m.id} className="flex items-center gap-2 text-[13px]">
              <span className="flex-1 truncate">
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
            </div>
          ))}
          <UserCombobox value={null} onChange={(u) => u && addMember(u)} placeholder="Add a member…" />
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
