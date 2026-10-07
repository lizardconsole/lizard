"use client";

import type { SaveFooterState } from "./save-footer-state";
import type { ValueOption } from "@/lib/types/options";
import { memo, useCallback, useEffect, useId, useMemo, useState } from "react";
import { useState as useImmerState } from "@/hooks/immer";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Search, X } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { DialogRoot as Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogFooter } from "@/components/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { UserCombobox, type UserOption } from "./user-combobox";
import { request } from "@/lib/request";
import { useDebounced } from "@/hooks/timer";
import { useAsyncSubmit } from "@/hooks/async-submit";

export type TeamMemberRole = "reader" | "editor" | "manager";

const MEMBER_RENDER_LIMIT = 50;

function sameRoster(a: TeamMemberDraft[], b: TeamMemberDraft[]): boolean {
  if (a.length !== b.length) return false;
  const roleById = new Map(b.map((m) => [m.id, m.teamRole]));
  return a.every((m) => roleById.get(m.id) === m.teamRole);
}

export const ROLE_COLOR: Record<TeamMemberRole, string> = {
  reader: "var(--muted-foreground)",
  editor: "var(--success)",
  manager: "var(--primary)",
};

export const ROLE_OPTIONS: ValueOption<TeamMemberRole, React.ReactNode>[] = [
  {
    value: "reader",
    label: <span style={{ color: ROLE_COLOR.reader }}>Reader</span>,
  },
  {
    value: "editor",
    label: (
      <span className="font-medium" style={{ color: ROLE_COLOR.editor }}>
        Editor
      </span>
    ),
  },
  {
    value: "manager",
    label: (
      <span className="font-medium" style={{ color: ROLE_COLOR.manager }}>
        Manager
      </span>
    ),
  },
];

export interface TeamMemberDraft {
  id: string;
  email: string;
  name: string | null;
  teamRole: TeamMemberRole;
}

interface RosterState {
  draft: TeamMemberDraft[];
  seeded: TeamMemberDraft[] | null;
  syncedFrom: TeamMemberDraft[] | null;
}

interface MemberRowProps {
  member: TeamMemberDraft;
  onRoleChange(id: string, role: TeamMemberRole): void;
  onRemove(id: string): void;
}

const MemberRow = memo(function MemberRow({ member, onRoleChange, onRemove }: MemberRowProps) {
  const label = member.name ? `${member.name} (${member.email})` : member.email;
  return (
    <li className="flex min-w-0 items-center gap-2 py-1.5 pr-1.5 pl-3 text-[13px]">
      <span className="min-w-0 flex-1 truncate" title={label}>
        {member.name || member.email}
        {member.name && <span style={{ color: "var(--muted-foreground-faint)" }}> ({member.email})</span>}
      </span>
      <DataSelect
        items={ROLE_OPTIONS}
        value={ROLE_OPTIONS.find((o) => o.value === member.teamRole) ?? null}
        onChange={(o) => o && onRoleChange(member.id, o.value)}
        getValue={(o) => o.value}
        getLabel={(o) => o.label}
        color={ROLE_COLOR[member.teamRole]}
        size="sm"
        className="w-auto"
      />
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label={`Remove ${member.name || member.email}`}
        title="Remove from team"
        onClick={() => onRemove(member.id)}
      >
        <X className="size-3.5" />
      </Button>
    </li>
  );
});

interface InviteUserFormProps {
  teamId: string;
  onCreated(member: TeamMemberDraft): void;
}

interface CreatedUser {
  id: string;
  email: string;
  name: string | null;
}

function InviteUserForm({ teamId, onCreated }: InviteUserFormProps) {
  const [open, setOpen] = useState(false);
  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [teamRole, setTeamRole] = useState<TeamMemberRole>("reader");
  const { busy, error, setError, run } = useAsyncSubmit();

  const reset = () => {
    setEmail("");
    setName("");
    setPassword("");
    setTeamRole("reader");
    setError(null);
    setOpen(false);
  };

  const submit = () =>
    run(async () => {
      const created = await request.post<CreatedUser>("/api/users", {
        email,
        name: name || undefined,
        password,
        role: "user",
        teams: [{ id: teamId, role: teamRole }],
      });
      onCreated({ id: created.id, email: created.email, name: created.name, teamRole });
      reset();
    });

  return (
    <>
      <Button variant="ghost" size="sm" className="self-start" onClick={() => setOpen(true)}>
        + Invite new user
      </Button>
      <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : reset())}>
        <DialogContent showCloseButton className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Invite new user</DialogTitle>
            <DialogDescription>Creates an account and adds them straight to this team.</DialogDescription>
          </DialogHeader>
          <div className="grid gap-2 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor={emailId}>
                Email *
              </label>
              <Input
                id={emailId}
                name="email"
                type="email"
                autoComplete="email"
                autoFocus
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>
            <div>
              <label className="label" htmlFor={nameId}>
                Name (optional)
              </label>
              <Input id={nameId} name="name" value={name} onChange={(e) => setName(e.target.value)} />
            </div>
            <div>
              <label className="label" htmlFor={passwordId}>
                Password * (min 8 chars)
              </label>
              <Input
                id={passwordId}
                name="new-password"
                type="password"
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
            <div>
              <label className="label">Role on this team</label>
              <DataSelect
                items={ROLE_OPTIONS}
                value={ROLE_OPTIONS.find((o) => o.value === teamRole) ?? null}
                onChange={(o) => o && setTeamRole(o.value)}
                className="w-full"
              />
            </div>
          </div>
          {error && (
            <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
              {error}
            </p>
          )}
          <DialogFooter>
            <Button variant="secondary" onClick={reset}>
              Cancel
            </Button>
            <AsyncButton disabled={busy || !email || password.length < 8} onClick={submit}>
              {busy ? "Creating…" : "Create & add"}
            </AsyncButton>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}

export interface TeamMembersEditorProps {
  teamId: string;
  invalidateQueryKey: unknown[];
  open?: boolean;
  onSaved?(): void;
  footer?(state: SaveFooterState): React.ReactNode;
}

export function TeamMembersEditor({ teamId, invalidateQueryKey, open = true, onSaved, footer }: TeamMembersEditorProps) {
  const qc = useQueryClient();

  const { data: members, isLoading } = useQuery<TeamMemberDraft[]>({
    queryKey: ["teams", teamId, "members"],
    queryFn: ({ signal }) => request<TeamMemberDraft[]>(`/api/teams/${teamId}/members`, { signal }),
    enabled: open,
  });

  const [roster, setRoster] = useImmerState<RosterState>({ draft: [], seeded: null, syncedFrom: null });
  const { draft, seeded } = roster;
  const [search, setSearch] = useState("");

  if (open && members && members !== roster.syncedFrom) {
    setRoster((r) => {
      r.syncedFrom = members;
      r.seeded = members;
      r.draft = members;
    });
  }

  useEffect(() => {
    if (!open) {
      setRoster((r) => {
        r.syncedFrom = null;
        r.seeded = null;
      });
      setSearch("");
    }
  }, [open]);

  const dirty = useMemo(() => seeded !== null && !sameRoster(draft, seeded), [draft, seeded]);

  const debouncedSearch = useDebounced(search, 150);

  const shown = useMemo(() => {
    const term = debouncedSearch.trim().toLowerCase();
    const matched = term ? draft.filter((m) => (m.name || "").toLowerCase().includes(term) || m.email.toLowerCase().includes(term)) : draft;
    return { rows: matched.slice(0, MEMBER_RENDER_LIMIT), total: matched.length };
  }, [draft, debouncedSearch]);
  const hidden = shown.total - shown.rows.length;

  const memberIds = useMemo(() => new Set(draft.map((m) => m.id)), [draft]);
  const addMember = (u: UserOption) => {
    if (memberIds.has(u.id)) return;
    setRoster((r) => {
      r.draft.push({ id: u.id, email: u.email, name: u.name, teamRole: "reader" });
    });
  };
  const removeMember = useCallback(
    (id: string) =>
      setRoster((r) => {
        r.draft = r.draft.filter((m) => m.id !== id);
      }),
    [],
  );
  const onInvited = useCallback((member: TeamMemberDraft) => {
    setRoster((r) => {
      r.draft.push(member);
      r.seeded?.push(member);
    });
  }, []);
  const setRole = useCallback(
    (id: string, teamRole: TeamMemberRole) =>
      setRoster((r) => {
        const m = r.draft.find((m) => m.id === id);
        if (m) m.teamRole = teamRole;
      }),
    [],
  );

  const save = async () => {
    const byId = new Map((seeded ?? []).map((m) => [m.id, m]));
    const draftIds = new Set(draft.map((m) => m.id));
    const additions = draft.filter((m) => !byId.has(m.id));
    const removals = (seeded ?? []).filter((m) => !draftIds.has(m.id));
    const roleChanges = draft.filter((m) => byId.has(m.id) && byId.get(m.id)!.teamRole !== m.teamRole);
    const promotions = roleChanges.filter((m) => m.teamRole === "manager");
    const otherRoleChanges = roleChanges.filter((m) => m.teamRole !== "manager");

    for (const m of additions) {
      await request.post(`/api/teams/${teamId}/members`, { userId: m.id });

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
    setRoster((r) => {
      r.seeded = r.draft;
    });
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
              <InputGroupInput value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search members…" />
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
            Loading members…
          </p>
        ) : draft.length === 0 ? (
          <p
            className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            No members yet.
          </p>
        ) : shown.total === 0 ? (
          <p
            className="rounded-lg border border-dashed px-3 py-6 text-center text-[13px]"
            style={{ color: "var(--muted-foreground-faint)" }}
          >
            No members match &quot;{debouncedSearch}&quot;.
          </p>
        ) : (
          <ul className="scrollbar-thin max-h-[45vh] divide-y overflow-x-hidden overflow-y-auto rounded-lg border">
            {shown.rows.map((m) => (
              <MemberRow key={m.id} member={m} onRoleChange={setRole} onRemove={removeMember} />
            ))}
          </ul>
        )}
        {hidden > 0 && (
          <p className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
            Showing {shown.rows.length} of {shown.total} — search to find anyone not listed.
          </p>
        )}
        <div className="flex flex-col gap-2">
          <UserCombobox
            value={null}
            onChange={(u) => u && addMember(u)}
            placeholder="Add a member…"
            className="w-full"
            excludeIds={memberIds}
          />
          <InviteUserForm teamId={teamId} onCreated={onInvited} />
        </div>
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

interface TeamMembersModalProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  teamId: string;
  invalidateQueryKey: unknown[];
}

export function TeamMembersModal({ open, onOpenChange, teamId, invalidateQueryKey }: TeamMembersModalProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent showCloseButton className="scrollbar-thin max-h-[90vh] overflow-x-hidden overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Manage members</DialogTitle>
          <DialogDescription>Managers can edit this roster and the team&apos;s connection grants.</DialogDescription>
        </DialogHeader>
        <TeamMembersEditor
          teamId={teamId}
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
