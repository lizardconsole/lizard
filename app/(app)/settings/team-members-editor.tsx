"use client";

import type { ValueOption } from "@/lib/types/options";
import type { PagedRows } from "@/lib/types/route";
import { memo, useState } from "react";
import Link from "next/link";
import { keepPreviousData, useQueries, useQuery, useQueryClient, type QueryFunctionContext } from "@tanstack/react-query";
import { Pencil, Search, UserPlus, X } from "lucide-react";
import { Button as AsyncButton } from "@/components/button";
import { Button } from "@/components/ui/button";
import { Dialog } from "@/components/dialog";
import { DataSelect } from "@/components/ui/data-select";
import { Skeleton } from "@/components/ui/skeleton";
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group";
import { UserAvatar, UsersCombobox, fetchUserById, type UserOption } from "./user-combobox";
import { search } from "@/lib/query-string";
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { membershipManagedBySSO } from "@/lib/auth/membership";
import { EmptyState, FilterChip, ListFooter } from "./team-list-ui";
import { useAsyncSubmit } from "@/hooks/async-submit";
import { useConfirm } from "@/hooks/alert";
import { SEARCH_DEBOUNCE_MS, teamPageHref, useTeamPageParams } from "./team-page-params";

export type TeamMemberRole = "reader" | "editor" | "manager";

const ROLE_COLOR: Record<TeamMemberRole, string> = {
  reader: "var(--muted-foreground-faint)",
  editor: "var(--success)",
  manager: "var(--primary)",
};

const ROLE_NAME: Record<TeamMemberRole, string> = {
  reader: "Reader",
  editor: "Editor",
  manager: "Manager",
};

const ROLE_PLURAL: Record<TeamMemberRole, string> = {
  reader: "Readers",
  editor: "Editors",
  manager: "Managers",
};

const ROLE_ORDER: TeamMemberRole[] = ["manager", "editor", "reader"];

interface RoleDotProps {
  role: TeamMemberRole;
}

function RoleDot({ role }: RoleDotProps) {
  return <span className="size-1.5 shrink-0 rounded-full" style={{ background: ROLE_COLOR[role] }} />;
}

interface RoleBadgeProps {
  role: TeamMemberRole;
}

function RoleBadge({ role }: RoleBadgeProps) {
  return (
    <span className="flex shrink-0 items-center gap-1.5 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
      <RoleDot role={role} />
      {ROLE_NAME[role]}
    </span>
  );
}

export const ROLE_OPTIONS: ValueOption<TeamMemberRole, React.ReactNode>[] = ROLE_ORDER.map((role) => ({
  value: role,
  label: (
    <span className="flex items-center gap-1.5">
      <RoleDot role={role} />
      {ROLE_NAME[role]}
    </span>
  ),
}));

export interface TeamMember {
  id: string;
  email: string;
  name: string | null;
  sso: boolean;
  hasPassword: boolean;
  teamRole: TeamMemberRole;
}

function membershipLocked(member: Pick<TeamMember, "sso">): boolean {
  return membershipManagedBySSO(config.auth.mode, member);
}

function SSOBadge() {
  return (
    <span
      className="shrink-0 rounded-full bg-muted px-1.5 py-px text-[10.5px] font-medium"
      style={{ color: "var(--muted-foreground)" }}
      title="Signs in with single sign-on; teams and roles come from the identity provider"
    >
      SSO
    </span>
  );
}

interface MemberRowProps {
  member: TeamMember;
  fullAccess: boolean;
  onEdit(member: TeamMember): void;
}

const MemberRow = memo(function MemberRow({ member, fullAccess, onEdit }: MemberRowProps) {
  const display = member.name || member.email;
  const locked = membershipLocked(member);
  return (
    <li className="flex min-w-0 items-center gap-3 px-3 py-2.5 transition-colors hover:bg-muted/40">
      <UserAvatar user={member} />
      <div className="min-w-0 flex-1">
        <p className="flex min-w-0 items-center gap-1.5 text-[13px] font-medium">
          <span className="truncate">{display}</span>
          {member.sso && config.auth.mode === "hybrid" && <SSOBadge />}
        </p>
        {member.name && (
          <p className="truncate text-[12px]" style={{ color: "var(--muted-foreground)" }}>
            {member.email}
          </p>
        )}
      </div>
      {fullAccess ? (
        <span className="shrink-0 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          Full access
        </span>
      ) : (
        <RoleBadge role={member.teamRole} />
      )}
      {locked ? (
        <span className="size-6 shrink-0" />
      ) : (
        <Button
          variant="ghost"
          size="icon-xs"
          className="shrink-0"
          aria-label={`Edit ${display}`}
          title="Edit member"
          onClick={() => onEdit(member)}
        >
          <Pencil className="size-3.5" />
        </Button>
      )}
    </li>
  );
});

interface MemberActions {
  add(userIds: string[], role: TeamMemberRole): Promise<void>;
  setRole(userId: string, role: TeamMemberRole): Promise<void>;
  remove(userId: string): Promise<void>;
}

function useMemberActions(teamId: string, invalidateQueryKey: unknown[]): MemberActions {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["teams", teamId, "members"] });
    qc.invalidateQueries({ queryKey: invalidateQueryKey });
    qc.invalidateQueries({ queryKey: ["users"] });
  };
  return {
    async add(userIds, role) {
      try {
        for (const userId of userIds) await request.post(`/api/teams/${teamId}/members`, { userId, role });
      } finally {
        refresh();
      }
    },
    async setRole(userId, role) {
      await request.patch(`/api/teams/${teamId}/members`, { userId, role });
      refresh();
    },
    async remove(userId) {
      await request.del(`/api/teams/${teamId}/members?userId=${encodeURIComponent(userId)}`);
      refresh();
    },
  };
}

interface AddMembersDialogProps {
  open: boolean;
  fullAccess: boolean;
  seedUserIds: string[];
  inviteHref: string | null;
  actions: MemberActions;
  onClose(): void;
}

function AddMembersDialog({ open, fullAccess, seedUserIds, inviteHref, actions, onClose }: AddMembersDialogProps) {
  const [users, setUsers] = useState<UserOption[]>([]);
  const [role, setRole] = useState<TeamMemberRole>("reader");
  const [seededFor, setSeededFor] = useState("");
  const { busy, error, setError, run } = useAsyncSubmit();

  const seedUsers = useQueries({
    queries: seedUserIds.map((id) => ({
      queryKey: ["users", "byId", id],
      queryFn: ({ signal }: QueryFunctionContext) => fetchUserById(id, signal),
      enabled: open,
    })),
  });
  const seedKey = seedUserIds.join(",");
  if (open && seedKey && seededFor !== seedKey && seedUsers.every((s) => !s.isPending)) {
    const loaded = seedUsers.flatMap((s) => (s.data ? [s.data] : []));
    setSeededFor(seedKey);
    setUsers((prev) => [...prev, ...loaded.filter((u) => !prev.some((p) => p.id === u.id))]);
  }

  const close = () => {
    setUsers([]);
    setRole("reader");
    setSeededFor("");
    setError(null);
    onClose();
  };

  const submit = () =>
    run(async () => {
      await actions.add(
        users.map((u) => u.id),
        fullAccess ? "manager" : role,
      );
      close();
    });

  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && close()}
      title="Add members"
      description={fullAccess ? "Admins get full access to everything." : "Pick people and the role they'll have on this team."}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={close}>
            Cancel
          </Button>
          <AsyncButton disabled={busy || users.length === 0} onClick={submit}>
            {busy ? "Adding…" : users.length > 1 ? `Add ${users.length} members` : "Add member"}
          </AsyncButton>
        </>
      }
    >
      <div className="space-y-4">
        <div>
          <label className="label">People</label>
          <UsersCombobox value={users} onChange={setUsers} placeholder="Search by name or email…" className="w-full" />
          <p className="mt-1 text-[11.5px]" style={{ color: "var(--muted-foreground-faint)" }}>
            People already on this team keep their current role.
          </p>
          {inviteHref && (
            <p className="mt-2 text-[12px]" style={{ color: "var(--muted-foreground)" }}>
              Not in the list?{" "}
              <Link href={inviteHref} className="font-medium hover:underline" style={{ color: "var(--primary)" }}>
                Create a new user
              </Link>
            </p>
          )}
        </div>
        {!fullAccess && (
          <div>
            <label className="label">Role</label>
            <DataSelect
              items={ROLE_OPTIONS}
              value={ROLE_OPTIONS.find((o) => o.value === role) ?? null}
              onChange={(o) => o && setRole(o.value)}
              className="w-full"
            />
          </div>
        )}
        {error && (
          <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

interface EditMemberDialogProps {
  member: TeamMember;
  fullAccess: boolean;
  actions: MemberActions;
  onClose(): void;
}

function EditMemberDialog({ member, fullAccess, actions, onClose }: EditMemberDialogProps) {
  const [role, setRole] = useState(member.teamRole);
  const { busy, error, run } = useAsyncSubmit();
  const confirmRemove = useConfirm({ confirmLabel: "Remove" });
  const display = member.name || member.email;

  const save = () =>
    run(async () => {
      if (role !== member.teamRole) await actions.setRole(member.id, role);
      onClose();
    });

  const remove = () =>
    run(async () => {
      if (!(await confirmRemove(`Remove ${display} from this team?`))) return;
      await actions.remove(member.id);
      onClose();
    });

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title="Edit member"
      size="md"
      footer={
        <>
          <Button variant="ghost" className="mr-auto" style={{ color: "var(--destructive)" }} disabled={busy} onClick={remove}>
            Remove from team
          </Button>
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
          {!fullAccess && (
            <AsyncButton disabled={busy || role === member.teamRole} onClick={save}>
              Save
            </AsyncButton>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="flex items-center gap-3">
          <UserAvatar user={member} />
          <div className="min-w-0">
            <p className="truncate text-[13px] font-medium">{display}</p>
            {member.name && (
              <p className="truncate text-[12px]" style={{ color: "var(--muted-foreground)" }}>
                {member.email}
              </p>
            )}
          </div>
        </div>
        {fullAccess ? (
          <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
            Admins have full access. Remove them from this team to take it away.
          </p>
        ) : (
          <div>
            <label className="label">Role</label>
            <DataSelect
              items={ROLE_OPTIONS}
              value={ROLE_OPTIONS.find((o) => o.value === role) ?? null}
              onChange={(o) => o && setRole(o.value)}
              className="w-full"
            />
          </div>
        )}
        {error && (
          <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}
      </div>
    </Dialog>
  );
}

export interface TeamMembersEditorProps {
  teamId: string;
  fullAccess?: boolean;
  invalidateQueryKey: unknown[];
}

export type RoleCounts = Record<TeamMemberRole, number>;

export function useTeamRoleCounts(teamId: string) {
  return useQuery<RoleCounts>({
    queryKey: ["teams", teamId, "members", "summary"],
    queryFn: ({ signal }) => request<RoleCounts>(`/api/teams/${teamId}/members/summary`, { signal }),
  });
}

export function totalMembers(counts: RoleCounts): number {
  return counts.manager + counts.editor + counts.reader;
}

interface TeamMembersPageQuery {
  teamId: string;
  q: string;
  role: TeamMemberRole | null;
  page: number;
  pageSize: number;
}

function useTeamMembersPage({ teamId, q, role, page, pageSize }: TeamMembersPageQuery) {
  return useQuery<PagedRows<TeamMember>>({
    queryKey: ["teams", teamId, "members", "page", q, role, page, pageSize],
    queryFn: ({ signal }) => request.page<TeamMember>(`/api/teams/${teamId}/members`, { params: { q, role, page, pageSize }, signal }),
    placeholderData: keepPreviousData,
  });
}

function useTeamMember(teamId: string, userId: string) {
  return useQuery<TeamMember>({
    queryKey: ["teams", teamId, "members", "byId", userId],
    queryFn: ({ signal }) => request<TeamMember>(`/api/teams/${teamId}/members/${userId}`, { signal }),
    enabled: !!userId,
  });
}

export function TeamMembersEditor({ teamId, fullAccess = false, invalidateQueryKey }: TeamMembersEditorProps) {
  const actions = useMemberActions(teamId, invalidateQueryKey);

  const pageSize = config.DEFAULT_PAGE_SIZE;
  const [{ q, page, role: roleFilter, add: adding, edit: editingId, created: createdUserId, user: presetUserIds }, setParams] =
    useTeamPageParams();
  const seedUserIds = createdUserId ? [createdUserId, ...presetUserIds] : presetUserIds;
  const [{ q: searchInput }, setSearchParams] = useTeamPageParams({ debounce: SEARCH_DEBOUNCE_MS });

  const { data: roleCounts } = useTeamRoleCounts(teamId);
  const { data, isLoading } = useTeamMembersPage({ teamId, q: q.trim(), role: roleFilter, page, pageSize });
  const { data: editing } = useTeamMember(teamId, editingId);
  const members = data?.rows ?? [];
  const matchedTotal = data?.total ?? 0;
  const teamTotal = roleCounts ? totalMembers(roleCounts) : 0;
  const totalPages = Math.max(1, Math.ceil(matchedTotal / pageSize));

  const ssoOnly = config.auth.mode === "sso";
  const inviteHref = ssoOnly
    ? null
    : `/settings/users/create${search({ redirect: teamPageHref(teamId, { add: "true", user: presetUserIds }) })}`;

  return (
    <section className="flex min-w-0 flex-col">
      <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
        {fullAccess
          ? "Everyone here is an admin with full access to every connection."
          : "Managers edit this team, editors can write where the team has write access, readers can only read."}
      </p>
      {ssoOnly && (
        <p className="mt-2 rounded-lg bg-muted px-3 py-2 text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
          Membership is managed by your identity provider. Assign the <code>roles</code> value{" "}
          <code>{fullAccess ? "admin" : "<team name>:<reader|editor|manager>"}</code> there; changes apply at each person&apos;s next
          sign-in.
        </p>
      )}

      <div className="mt-4 flex flex-col gap-2 sm:flex-row">
        <InputGroup className="sm:flex-1">
          <InputGroupAddon>
            <Search className="size-3.5" />
          </InputGroupAddon>
          <InputGroupInput
            value={searchInput}
            onChange={(e) => setSearchParams({ q: e.target.value, page: null })}
            placeholder="Search members…"
          />
          {searchInput && (
            <InputGroupAddon align="inline-end">
              <InputGroupButton aria-label="Clear search" title="Clear search" onClick={() => setSearchParams({ q: null, page: null })}>
                <X className="size-3" />
              </InputGroupButton>
            </InputGroupAddon>
          )}
        </InputGroup>
        {!ssoOnly && (
          <Button onClick={() => setParams({ add: true })}>
            <UserPlus className="size-3.5" />
            Add members
          </Button>
        )}
      </div>

      {!fullAccess && roleCounts && teamTotal > 0 && (
        <div className="mt-3 flex flex-wrap items-center gap-1">
          <FilterChip label="All" count={teamTotal} active={!roleFilter} onClick={() => setParams({ role: null, page: null })} />
          {ROLE_ORDER.map((role) => (
            <FilterChip
              key={role}
              label={ROLE_PLURAL[role]}
              count={roleCounts[role]}
              color={ROLE_COLOR[role]}
              active={roleFilter === role}
              onClick={() => setParams({ role, page: null })}
            />
          ))}
        </div>
      )}

      <div className="mt-3">
        {isLoading ? (
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12 rounded-lg" />
            ))}
          </div>
        ) : teamTotal === 0 && matchedTotal === 0 ? (
          <EmptyState>
            {ssoOnly
              ? "No members yet. People with a matching role join when they sign in."
              : "No members yet. Add people who already have an account, or invite someone new."}
          </EmptyState>
        ) : matchedTotal === 0 ? (
          <EmptyState>No members match.</EmptyState>
        ) : (
          <ul className="divide-y overflow-hidden rounded-lg border">
            {members.map((m) => (
              <MemberRow key={m.id} member={m} fullAccess={fullAccess} onEdit={(member) => setParams({ edit: member.id })} />
            ))}
          </ul>
        )}
        <ListFooter page={page} pageSize={pageSize} total={matchedTotal} totalPages={totalPages} onPage={(p) => setParams({ page: p })} />
      </div>

      <AddMembersDialog
        open={adding && !ssoOnly}
        fullAccess={fullAccess}
        seedUserIds={seedUserIds}
        inviteHref={inviteHref}
        actions={actions}
        onClose={() => setParams({ add: null, created: null, user: null })}
      />
      {editing && !membershipLocked(editing) && (
        <EditMemberDialog
          key={editing.id}
          member={editing}
          fullAccess={fullAccess}
          actions={actions}
          onClose={() => setParams({ edit: null })}
        />
      )}
    </section>
  );
}
