"use client";

import type { ValueOption } from "@/lib/types/options";
import type { PagedRows } from "@/lib/types/route";
import { useEffect, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { z } from "zod";
import { Pencil, Search, UserPlus } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { usePermission } from "@/hooks/permission";
import { Button } from "@/components/ui/button";
import { Pagination } from "@/components/pagination";
import { Card } from "@/components/ui/card";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { DataSelect } from "@/components/ui/data-select";
import { TeamPicker, useTeam } from "./teams-combobox";
import { membershipManagedBySSO } from "@/lib/auth/membership";
import { search } from "@/lib/query-string";
import { UserAvatar } from "./user-combobox";
import { request } from "@/lib/request";
import { useConfirm } from "@/hooks/alert";
import { useDebounced } from "@/hooks/timer";
import { createQuerySchema } from "@/hooks/query-schema";
import { config } from "@/config/client";
import { ADMIN_TEAM } from "@/lib/auth/admin-team";

export type TeamRole = "reader" | "editor" | "manager";

const TEAM_ROLE_COLOR: Record<TeamRole, string> = {
  reader: "var(--muted-foreground)",
  editor: "var(--success)",
  manager: "var(--primary)",
};

export interface TeamMembershipSummary {
  id: string;
  name: string;
  label: string;
  role: TeamRole;
}

export interface UserRow {
  id: string;
  email: string;
  name: string | null;
  sso: boolean;
  hasPassword: boolean;
  disabled: boolean;
  createdAt: string;
  teams: TeamMembershipSummary[];
}

interface UserPatch {
  disabled: boolean;
  password: string;
}

interface TeamSummaryProps {
  teams: TeamMembershipSummary[];
}

function TeamSummary({ teams }: TeamSummaryProps) {
  if (teams.length === 0) {
    return (
      <p className="text-[11.5px] mt-0.5" style={{ color: "var(--destructive)" }}>
        No teams — this account can't access anything yet
      </p>
    );
  }
  return (
    <p className="text-[11.5px] mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
      {teams.map((t) => (
        <span key={t.id} style={{ color: "var(--muted-foreground-faint)" }}>
          {t.label} {t.name !== ADMIN_TEAM && <span style={{ color: TEAM_ROLE_COLOR[t.role] }}>({t.role})</span>}
        </span>
      ))}
    </p>
  );
}

const TEAM_ROLE_OPTIONS: ValueOption<TeamRole, React.ReactNode>[] = [
  { value: "reader", label: <span style={{ color: TEAM_ROLE_COLOR.reader }}>Reader</span> },
  {
    value: "editor",
    label: (
      <span className="font-medium" style={{ color: TEAM_ROLE_COLOR.editor }}>
        Editor
      </span>
    ),
  },
  {
    value: "manager",
    label: (
      <span className="font-medium" style={{ color: TEAM_ROLE_COLOR.manager }}>
        Manager
      </span>
    ),
  },
];

interface UserCardProps {
  user: UserRow;
  currentUserId: string;
  isAdmin: boolean;
}

function UserCard({ user, currentUserId, isAdmin }: UserCardProps) {
  const qc = useQueryClient();
  const canAddToTeam = !membershipManagedBySSO(config.auth.mode, user);
  const confirmDelete = useConfirm({
    description:
      "This can't be undone. Their shared saved filters stay, managed by admins; their private ones are deleted. A user who still owns dashboards can't be deleted until each is given a new owner in its settings, or deleted.",
    confirmLabel: "Delete user",
  });

  const patch = useMutation({
    mutationFn: (fields: Partial<UserPatch>) => request.patch(`/api/users/${user.id}`, fields),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  const del = useMutation({
    mutationFn: () => request.del(`/api/users/${user.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  const isSelf = user.id === currentUserId;
  const canModify = isAdmin && !isSelf;

  return (
    <Card className="p-4 space-y-2">
      <div className="flex items-start gap-3">
        <UserAvatar user={user} className="mt-0.5" />
        <div className="flex-1 min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
              {user.name || user.email}
            </span>
            {user.name && (
              <span className="text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
                {user.email}
              </span>
            )}
            {user.disabled && (
              <span
                className="text-[11px] font-semibold px-1.5 py-0.5 rounded"
                style={{
                  background: "var(--destructive-soft)",
                  color: "var(--destructive)",
                }}
              >
                disabled
              </span>
            )}
            {isSelf && (
              <span className="text-[11px]" style={{ color: "var(--muted-foreground-faint)" }}>
                (you)
              </span>
            )}
          </div>
          <TeamSummary teams={user.teams} />
        </div>
      </div>

      {patch.isError && <p style={{ color: "var(--destructive)" }}>{patch.error?.message}</p>}

      <div className="flex items-center gap-1.5 self-end mt-auto">
        {canAddToTeam && (
          <Button
            variant="secondary"
            size="icon-sm"
            title="Add to team"
            nativeButton={false}
            render={<Link href={`/settings/teams${search({ user: user.id })}`} />}
          >
            <UserPlus className="size-3.5" />
          </Button>
        )}

        {canModify && (
          <Button
            variant="secondary"
            size="icon-sm"
            title="Edit"
            nativeButton={false}
            render={<Link href={`/settings/users/${user.id}/edit`} />}
          >
            <Pencil className="size-3.5" />
          </Button>
        )}

        {canModify && (
          <Button
            variant="secondary"
            size="sm"
            title={user.disabled ? "Enable user" : "Disable user"}
            disabled={patch.isPending}
            onClick={() => patch.mutate({ disabled: !user.disabled })}
          >
            {user.disabled ? "Enable" : "Disable"}
          </Button>
        )}

        {canModify && (
          <Button
            variant="secondary"
            size="sm"
            style={{ color: "var(--destructive)" }}
            onClick={async () => {
              if (!(await confirmDelete(`Delete "${user.name || user.email}"?`))) return;
              del.mutate();
            }}
          >
            Delete
          </Button>
        )}
      </div>
    </Card>
  );
}

const TEAM_ROLE_FILTER_OPTIONS = TEAM_ROLE_OPTIONS;

const useUsersParams = createQuerySchema({
  q: z.string().default(""),
  teamRole: z.enum(["reader", "editor", "manager"]).nullable().default(null),
  teamId: z.string().default(""),
  page: z.coerce.number().default(0),
});

export function UsersTab() {
  const DEFAULT_PAGE_SIZE = config.DEFAULT_PAGE_SIZE;
  const { user: self } = useAuth();
  const { isAdmin, canManage } = usePermission();

  const [{ q: urlQ, teamRole: teamRoleFilter, teamId: teamFilter, page: pageParam }, setParams] = useUsersParams();
  const { team: teamFilterInfo } = useTeam(teamFilter || undefined);
  const page = Math.max(1, pageParam || 1);

  const [searchDraft, setSearchDraft] = useState(urlQ);
  const debouncedSearch = useDebounced(searchDraft, 200);
  useEffect(() => {
    if (debouncedSearch !== urlQ) setParams({ q: debouncedSearch, page: null });
  }, [debouncedSearch]);

  const { data, isLoading: usersLoading } = useQuery<PagedRows<UserRow>>({
    queryKey: ["users", urlQ, teamRoleFilter, teamFilter, page],
    queryFn: ({ signal }) =>
      request.page<UserRow>("/api/users", {
        params: {
          q: urlQ,
          teamId: teamFilter || undefined,
          teamRole: teamRoleFilter,
          page,
          pageSize: DEFAULT_PAGE_SIZE,
        },
        signal,
      }),
    enabled: canManage,
  });
  const users = data?.rows ?? [];
  const total = data?.total ?? 0;
  const totalPages = Math.max(1, Math.ceil(total / DEFAULT_PAGE_SIZE));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Users</h2>
          <p className="text-[13px] mt-0.5" style={{ color: "var(--muted-foreground)" }}>
            Manage who can access Lizard. Database access is granted by team, in the Teams tab.
          </p>
        </div>
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <InputGroup className="w-full sm:max-w-64">
            <InputGroupAddon>
              <Search className="size-3.5" />
            </InputGroupAddon>
            <InputGroupInput value={searchDraft} onChange={(e) => setSearchDraft(e.target.value)} placeholder="Search by name or email…" />
          </InputGroup>
          <DataSelect
            items={TEAM_ROLE_FILTER_OPTIONS}
            value={TEAM_ROLE_FILTER_OPTIONS.find((o) => o.value === teamRoleFilter) ?? null}
            onChange={(o) => setParams({ teamRole: o?.value ?? null, page: null })}
            placeholder="Any permission"
            clearable
            clearLabel="Any permission"
            className="w-full sm:w-auto bg-card"
          />
          <TeamPicker
            value={teamFilterInfo}
            onChange={(t) => setParams({ teamId: t?.id ?? null, page: null })}
            placeholder="Any team"
            className="w-full sm:w-auto bg-card"
          />
        </div>
        {canManage && config.auth.mode !== "sso" && (
          <Button className="w-full sm:w-auto" nativeButton={false} render={<Link href="/settings/users/create" />}>
            + New user
          </Button>
        )}
      </div>

      {usersLoading ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </p>
      ) : users.length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
          No users match these filters.
        </p>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {users.map((u) => (
            <UserCard key={u.id} user={u} currentUserId={self!.id} isAdmin={isAdmin} />
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          <span>
            Showing {(page - 1) * DEFAULT_PAGE_SIZE + 1}–{Math.min(page * DEFAULT_PAGE_SIZE, total)} of {total}
          </span>
          <Pagination page={page} total={totalPages} onChange={(p) => setParams({ page: p })} />
        </div>
      )}
    </div>
  );
}
