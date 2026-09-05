"use client";

import { useEffect, useId, useMemo, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Loader2, Pencil, Search, X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/ui/input-group";
import { DataSelect } from "@/components/ui/data-select";
import {
  Combobox,
  ComboboxInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxList,
  ComboboxItem,
} from "@/components/ui/combobox";
import type { TeamOption } from "./teams-combobox";
import { withParams, request } from "@/lib/request";
import { useAsyncSubmit } from "@/hooks/use-async-submit";
import { useConfirm } from "@/hooks/alert";
import { useDebounced } from "@/hooks/use-debounced";
import { DEFAULT_PAGE_SIZE } from "@/config";

type Role = "admin" | "user";
type TeamRole = "reader" | "editor" | "manager";

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: "admin", label: "admin" },
  { value: "user", label: "user" },
];

// Colors match the role picker in team-members-modal.tsx, so the same tier
// reads the same way in both places.
const TEAM_ROLE_COLOR: Record<TeamRole, string> = {
  reader: "var(--muted-foreground)",
  editor: "var(--success)",
  manager: "var(--primary)",
};

interface TeamMembershipSummary {
  id: string;
  name: string;
  role: TeamRole;
}

interface UserRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  disabled: boolean;
  createdAt: string;
  // Team + role, not just team names: a plain "user" role has no access at
  // all on its own — this is the summary that actually says what someone
  // can do, so it carries more weight on the row than the global role does.
  teams: TeamMembershipSummary[];
}

// ---------- sub-components ----------

// Admin is the only global role worth calling out — a bare "user" grants
// nothing by itself (see the team summary below), so showing a badge for it
// would just be noise repeating what "no admin badge" already says.
function RoleBadge({ role }: { role: Role }) {
  if (role !== "admin") return null;
  return (
    <span
      className="text-[11px] font-semibold px-1.5 py-0.5 rounded"
      style={{ background: "var(--primary-soft)", color: "var(--primary)" }}
    >
      admin
    </span>
  );
}

function TeamSummary({ role, teams }: { role: Role; teams: TeamMembershipSummary[] }) {
  if (role === "admin") {
    return (
      <p className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
        All connections (admin)
      </p>
    );
  }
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
          {t.name} <span style={{ color: TEAM_ROLE_COLOR[t.role] }}>({t.role})</span>
        </span>
      ))}
    </p>
  );
}

const TEAM_ROLE_OPTIONS: { value: TeamRole; label: React.ReactNode }[] = [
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

// Adding someone to a team from here used to only add plain membership (the
// "reader" default) with no way to also pick their role — you'd add someone
// to Pharmacy expecting them to be able to query it, and they couldn't,
// because getting them to editor/manager needed a second trip to Teams >
// Manage members. This puts the role picker right where the team is added.
//
// Searches /api/teams/search as you type rather than taking a preloaded
// team list — same reasoning as UserCombobox: a deployment with hundreds of
// teams shouldn't ship the whole registry to fill one picker.
function TeamMembershipsEditor({
  value,
  onChange,
}: {
  value: TeamMembershipSummary[];
  onChange: (next: TeamMembershipSummary[]) => void;
}) {
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState(false);
  const debounced = useDebounced(search, 250);
  const selectedIds = useMemo(() => new Set(value.map((t) => t.id)), [value]);

  const { data: found = [], isFetching } = useQuery<TeamOption[]>({
    queryKey: ["teams", "search", debounced],
    queryFn: ({ signal }) =>
      request<TeamOption[]>("/api/teams/search", { params: { q: debounced, limit: 20 }, signal }),
    enabled: open,
  });
  const loading = useDebounced(isFetching, 250);
  const pickable = useMemo(() => found.filter((t) => !selectedIds.has(t.id)), [found, selectedIds]);

  const addTeam = (t: TeamOption) => onChange([...value, { id: t.id, name: t.name, role: "reader" }]);
  const removeTeam = (id: string) => onChange(value.filter((t) => t.id !== id));
  const setRole = (id: string, role: TeamRole) => onChange(value.map((t) => (t.id === id ? { ...t, role } : t)));

  return (
    <div className="space-y-1.5">
      {value.length > 0 && (
        <ul className="divide-y rounded-lg border">
          {value.map((t) => (
            <li key={t.id} className="flex items-center gap-2 py-1.5 pr-1.5 pl-3 text-[13px]">
              <span className="min-w-0 flex-1 truncate">{t.name}</span>
              <DataSelect
                items={TEAM_ROLE_OPTIONS}
                value={TEAM_ROLE_OPTIONS.find((o) => o.value === t.role) ?? null}
                onChange={(o) => o && setRole(t.id, o.value)}
                getValue={(o) => o.value}
                getLabel={(o) => o.label}
                color={TEAM_ROLE_COLOR[t.role]}
                size="sm"
                className="w-auto"
              />
              <Button
                variant="ghost"
                size="icon-xs"
                aria-label={`Remove ${t.name}`}
                title="Remove from team"
                onClick={() => removeTeam(t.id)}
              >
                <X className="size-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Combobox<TeamOption>
        items={pickable}
        value={null}
        isItemEqualToValue={(a, b) => a.id === b.id}
        onValueChange={(t) => t && addTeam(t)}
        inputValue={search}
        onInputValueChange={setSearch}
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (next) setSearch("");
        }}
        // The server already matched on name — filtering again here would
        // hide results it deliberately returned.
        filter={null}
        autoHighlight
        itemToStringLabel={(t) => t.name}
      >
        <ComboboxInput placeholder="Add a team…" className="w-full" showClear>
          {loading && (
            <Loader2 className="pointer-events-none absolute top-1/2 right-8 size-3.5 -translate-y-1/2 animate-spin text-muted-foreground" />
          )}
        </ComboboxInput>
        <ComboboxContent>
          <ComboboxEmpty>No matching teams</ComboboxEmpty>
          <ComboboxList>
            {(t: TeamOption) => (
              <ComboboxItem key={t.id} value={t}>
                <span className="min-w-0 flex-1 truncate">{t.name}</span>
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
    </div>
  );
}

function EditUserForm({ user, onDone }: { user: UserRow; onDone: () => void }) {
  const qc = useQueryClient();
  const nameId = useId();
  const passwordId = useId();
  const [name, setName] = useState(user.name ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(user.role);
  const [selectedTeams, setSelectedTeams] = useState<TeamMembershipSummary[]>(user.teams);
  const { busy, error, run } = useAsyncSubmit();

  const submit = () =>
    run(async () => {
      const fields: { name?: string | null; password?: string; role?: Role } = {};
      if (name !== (user.name ?? "")) fields.name = name || null;
      if (password) fields.password = password;
      if (role !== user.role) fields.role = role;
      if (Object.keys(fields).length > 0) {
        await request.patch(`/api/users/${user.id}`, fields);
      }

      const originalById = new Map(user.teams.map((t) => [t.id, t]));
      const selectedIds = new Set(selectedTeams.map((t) => t.id));
      const added = selectedTeams.filter((t) => !originalById.has(t.id));
      const removed = user.teams.filter((t) => !selectedIds.has(t.id));
      // Kept but re-assigned a different role, e.g. reader → editor.
      const roleChanged = selectedTeams.filter((t) => {
        const original = originalById.get(t.id);
        return !!original && original.role !== t.role;
      });
      await Promise.all([
        ...added.map(async (t) => {
          await request.post(`/api/teams/${t.id}/members`, { userId: user.id });
          // POST always adds at the "reader" default — anything else needs a
          // follow-up PATCH.
          if (t.role !== "reader") {
            await request.patch(`/api/teams/${t.id}/members`, { userId: user.id, role: t.role });
          }
        }),
        ...removed.map((t) => request.del(`/api/teams/${t.id}/members?userId=${encodeURIComponent(user.id)}`)),
        ...roleChanged.map((t) => request.patch(`/api/teams/${t.id}/members`, { userId: user.id, role: t.role })),
      ]);

      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      onDone();
    });

  return (
    <div className="mt-2 space-y-2">
      <div className="grid sm:grid-cols-3 gap-2">
        <div>
          <label className="label" htmlFor={nameId}>
            Name
          </label>
          <Input id={nameId} name="name" value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label" htmlFor={passwordId}>
            New password
          </label>
          <Input
            id={passwordId}
            name="new-password"
            type="password"
            autoComplete="new-password"
            placeholder="leave blank to keep current"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
          />
        </div>
        <div>
          <label className="label">Role</label>
          <DataSelect
            items={ROLE_OPTIONS}
            value={ROLE_OPTIONS.find((o) => o.value === role) ?? null}
            onChange={(o) => {
              if (!o) return;
              setRole(o.value);
              // Admin already bypasses team-scoped access entirely — clearing
              // this out avoids saving stale memberships that'd do nothing.
              if (o.value === "admin") setSelectedTeams([]);
            }}
            className="w-full"
          />
        </div>
      </div>
      {role === "user" && (
        <div>
          <label className="label">Teams</label>
          <TeamMembershipsEditor value={selectedTeams} onChange={setSelectedTeams} />
        </div>
      )}
      {error && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      <Button size="sm" disabled={busy || (password.length > 0 && password.length < 8)} onClick={submit}>
        {busy ? "Saving…" : "Save"}
      </Button>
    </div>
  );
}

function UserCard({ user, currentUserId }: { user: UserRow; currentUserId: string }) {
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const confirmDelete = useConfirm({
    description:
      "This can't be undone. A user who still owns dashboards or saved views can't be deleted until those are reassigned or removed.",
    confirmLabel: "Delete user",
  });

  const patch = useMutation({
    mutationFn: (fields: Partial<{ role: Role; disabled: boolean; password: string }>) =>
      request.patch(`/api/users/${user.id}`, fields),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  const del = useMutation({
    mutationFn: () => request.del(`/api/users/${user.id}`),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  const isSelf = user.id === currentUserId;

  return (
    <Card className="p-4 space-y-2">
      <div className="flex items-start gap-3">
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
            <RoleBadge role={user.role} />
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
          <TeamSummary role={user.role} teams={user.teams} />
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {editing ? (
            <Button variant="ghost" size="icon-sm" title="Close" onClick={() => setEditing(false)}>
              <X className="size-3.5" />
            </Button>
          ) : (
            <>
              {/* Not for isSelf — you manage your own name/password from
                  /profile, not by editing your own row in this admin list. */}
              {!isSelf && (
                <Button variant="secondary" size="icon-sm" title="Edit" onClick={() => setEditing(true)}>
                  <Pencil className="size-3.5" />
                </Button>
              )}

              {!isSelf && (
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

              {!isSelf && (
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
            </>
          )}
        </div>
      </div>

      {editing && <EditUserForm user={user} onDone={() => setEditing(false)} />}

      {patch.isError && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {patch.error?.message}
        </p>
      )}
    </Card>
  );
}

function CreateUserForm({
  open,
  onOpenChange,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onCreated: () => void;
}) {
  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [selectedTeams, setSelectedTeams] = useState<TeamMembershipSummary[]>([]);
  const { busy, error, setError, run } = useAsyncSubmit();

  const reset = () => {
    setEmail("");
    setName("");
    setPassword("");
    setRole("user");
    setSelectedTeams([]);
    setError(null);
    onOpenChange(false);
  };

  const submit = () =>
    run(async () => {
      await request.post("/api/users", {
        email,
        name: name || undefined,
        password,
        role,
        teams: selectedTeams.map((t) => ({ id: t.id, role: t.role })),
      });
      reset();
      onCreated();
    });

  if (!open) return null;

  return (
    <Card className="p-4 space-y-3">
      <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
        Create user
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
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
          <label className="label">Role</label>
          <DataSelect
            items={ROLE_OPTIONS}
            value={ROLE_OPTIONS.find((o) => o.value === role) ?? null}
            onChange={(o) => {
              if (!o) return;
              setRole(o.value);
              if (o.value === "admin") setSelectedTeams([]);
            }}
            className="w-full"
          />
        </div>
      </div>
      {role === "user" && (
        <div>
          <label className="label">Teams</label>
          <TeamMembershipsEditor value={selectedTeams} onChange={setSelectedTeams} />
        </div>
      )}
      {error && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {error}
        </p>
      )}
      <div className="flex gap-2">
        <Button disabled={busy || !email || password.length < 8} onClick={submit}>
          {busy ? "Creating…" : "Create"}
        </Button>
        <Button variant="secondary" onClick={reset}>
          Cancel
        </Button>
      </div>
    </Card>
  );
}

// ---------- tab ----------

// Global role and team-role filters share option shape with the pickers
// above — same colors, same values, one definition each.
const ROLE_FILTER_OPTIONS = ROLE_OPTIONS;
const TEAM_ROLE_FILTER_OPTIONS = TEAM_ROLE_OPTIONS;

export function UsersTab() {
  const { user: self, isAdmin } = useAuth();
  const qc = useQueryClient();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [createOpen, setCreateOpen] = useState(false);

  // Search/filters/page all live in the URL — reloading, sharing a link, or
  // hitting back after opening a user restores the same slice of the list
  // instead of silently resetting to page 1 with no filters.
  const urlQ = searchParams.get("q") ?? "";
  const roleParam = searchParams.get("role");
  const roleFilter = roleParam === "admin" || roleParam === "user" ? roleParam : null;
  const teamRoleParam = searchParams.get("teamRole");
  const teamRoleFilter =
    teamRoleParam === "reader" || teamRoleParam === "editor" || teamRoleParam === "manager" ? teamRoleParam : null;
  const page = Math.max(1, Number(searchParams.get("page")) || 1);

  function updateParams(patch: Record<string, string | null>) {
    const next = new URLSearchParams(searchParams);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") next.delete(key);
      else next.set(key, value);
    }
    router.replace(`?${next.toString()}`, { scroll: false });
  }

  // A local draft so typing doesn't fire a URL update (and a request) on
  // every keystroke — committed to the URL, debounced, once typing pauses.
  const [searchDraft, setSearchDraft] = useState(urlQ);
  const debouncedSearch = useDebounced(searchDraft, 300);
  useEffect(() => {
    if (debouncedSearch !== urlQ) updateParams({ q: debouncedSearch, page: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [debouncedSearch]);

  const { data, isLoading: usersLoading } = useQuery<{ rows: UserRow[]; total: number }>({
    queryKey: ["users", urlQ, roleFilter, teamRoleFilter, page],
    queryFn: async ({ signal }) => {
      const res = await fetch(
        withParams("/api/users", { q: urlQ, role: roleFilter, teamRole: teamRoleFilter, page, pageSize: DEFAULT_PAGE_SIZE }),
        { signal },
      );
      const rows = (await res.json()) as UserRow[];
      const total = Number(res.headers.get("X-Total-Count")) || rows.length;
      return { rows, total };
    },
    enabled: isAdmin,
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
            <InputGroupInput
              value={searchDraft}
              onChange={(e) => setSearchDraft(e.target.value)}
              placeholder="Search by name or email…"
            />
          </InputGroup>
          <DataSelect
            items={ROLE_FILTER_OPTIONS}
            value={ROLE_FILTER_OPTIONS.find((o) => o.value === roleFilter) ?? null}
            onChange={(o) => updateParams({ role: o?.value ?? null, page: null })}
            placeholder="Any role"
            clearable
            clearLabel="Any role"
            className="w-full sm:w-auto bg-card"
          />
          <DataSelect
            items={TEAM_ROLE_FILTER_OPTIONS}
            value={TEAM_ROLE_FILTER_OPTIONS.find((o) => o.value === teamRoleFilter) ?? null}
            onChange={(o) => updateParams({ teamRole: o?.value ?? null, page: null })}
            placeholder="Any permission"
            clearable
            clearLabel="Any permission"
            className="w-full sm:w-auto bg-card"
          />
        </div>
        {isAdmin && !createOpen && (
          <Button className="w-full sm:w-auto" onClick={() => setCreateOpen(true)}>
            + New user
          </Button>
        )}
      </div>

      <CreateUserForm
        open={createOpen}
        onOpenChange={setCreateOpen}
        onCreated={() => qc.invalidateQueries({ queryKey: ["users"] })}
      />

      {usersLoading ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </p>
      ) : users.length === 0 ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
          No users match these filters.
        </p>
      ) : (
        <div className="space-y-3">
          {users.map((u) => (
            <UserCard key={u.id} user={u} currentUserId={self!.id} />
          ))}
        </div>
      )}

      {total > 0 && (
        <div className="flex items-center justify-between text-[12px]" style={{ color: "var(--muted-foreground)" }}>
          <span>
            Showing {(page - 1) * DEFAULT_PAGE_SIZE + 1}–{Math.min(page * DEFAULT_PAGE_SIZE, total)} of {total}
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={page <= 1}
              onClick={() => updateParams({ page: String(page - 1) })}
            >
              Previous
            </Button>
            <span>
              Page {page} of {totalPages}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={page >= totalPages}
              onClick={() => updateParams({ page: String(page + 1) })}
            >
              Next
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
