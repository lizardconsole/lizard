"use client";

import { useId, useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { TeamsCombobox } from "@/app/(app)/settings/teams-combobox";
import type { TeamOption } from "@/app/(app)/settings/teams-combobox";
import { request } from "@/lib/api-client";
import { useAsyncSubmit } from "@/hooks/use-async-submit";
import { useConfirm } from "@/hooks/alert";

type Role = "admin" | "editor" | "viewer";

const ROLE_OPTIONS: { value: Role; label: string }[] = [
  { value: "admin", label: "admin" },
  { value: "editor", label: "editor" },
  { value: "viewer", label: "viewer" },
];

interface UserRow {
  id: string;
  email: string;
  name: string | null;
  role: Role;
  disabled: boolean;
  createdAt: string;
  teams: TeamOption[];
}

// ---------- sub-components ----------

function RoleBadge({ role }: { role: Role }) {
  const color = role === "admin" ? "var(--primary)" : role === "editor" ? "var(--success)" : "var(--muted-foreground)";
  return (
    <span
      className="text-[11px] font-semibold px-1.5 py-0.5 rounded"
      style={{ background: "var(--primary-soft)", color }}
    >
      {role}
    </span>
  );
}

function EditUserForm({ user, allTeams, onDone }: { user: UserRow; allTeams: TeamOption[]; onDone: () => void }) {
  const qc = useQueryClient();
  const nameId = useId();
  const passwordId = useId();
  const [name, setName] = useState(user.name ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(user.role);
  const [selectedTeams, setSelectedTeams] = useState<TeamOption[]>(user.teams);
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

      const originalIds = new Set(user.teams.map((t) => t.id));
      const selectedIds = new Set(selectedTeams.map((t) => t.id));
      const added = selectedTeams.filter((t) => !originalIds.has(t.id));
      const removed = user.teams.filter((t) => !selectedIds.has(t.id));
      await Promise.all([
        ...added.map((t) => request.post(`/api/teams/${t.id}/members`, { userId: user.id })),
        ...removed.map((t) => request.del(`/api/teams/${t.id}/members?userId=${encodeURIComponent(user.id)}`)),
      ]);

      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      onDone();
    });

  return (
    <div className="mt-2 space-y-2">
      <div className="grid grid-cols-3 gap-2">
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
            onChange={(o) => o && setRole(o.value)}
            className="w-full"
          />
        </div>
      </div>
      <div>
        <label className="label">Teams</label>
        <TeamsCombobox teams={allTeams} value={selectedTeams} onChange={setSelectedTeams} />
      </div>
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

function UserCard({
  user,
  currentUserId,
  allTeams,
}: {
  user: UserRow;
  currentUserId: string;
  allTeams: TeamOption[];
}) {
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
          <p className="text-[11.5px] mt-0.5" style={{ color: "var(--muted-foreground-faint)" }}>
            {user.role === "admin"
              ? "All connections (admin)"
              : user.teams.length === 0
                ? "No teams"
                : user.teams.map((t) => t.name).join(", ")}
          </p>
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
                  {user.disabled ? "enable" : "disable"}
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
                  delete
                </Button>
              )}
            </>
          )}
        </div>
      </div>

      {editing && <EditUserForm user={user} allTeams={allTeams} onDone={() => setEditing(false)} />}

      {patch.isError && (
        <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
          {patch.error?.message}
        </p>
      )}
    </Card>
  );
}

function CreateUserForm({ teams, onCreated }: { teams: TeamOption[]; onCreated: () => void }) {
  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [selectedTeams, setSelectedTeams] = useState<TeamOption[]>([]);
  const { busy, error, setError, run } = useAsyncSubmit();

  const reset = () => {
    setEmail("");
    setName("");
    setPassword("");
    setRole("viewer");
    setSelectedTeams([]);
    setError(null);
    setOpen(false);
  };

  const submit = () =>
    run(async () => {
      await request.post("/api/users", {
        email,
        name: name || undefined,
        password,
        role,
        teamIds: selectedTeams.map((t) => t.id),
      });
      reset();
      onCreated();
    });

  if (!open) {
    return <Button onClick={() => setOpen(true)}>+ New user</Button>;
  }

  return (
    <Card className="p-4 space-y-3">
      <p className="font-medium text-[14px]" style={{ color: "var(--foreground)" }}>
        Create user
      </p>
      <div className="grid grid-cols-2 gap-3">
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
            onChange={(o) => o && setRole(o.value)}
            className="w-full"
          />
        </div>
      </div>
      <div>
        <label className="label">Teams</label>
        <TeamsCombobox teams={teams} value={selectedTeams} onChange={setSelectedTeams} />
      </div>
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

export function UsersTab() {
  const { user: self, isAdmin } = useAuth();
  const qc = useQueryClient();

  const { data: users, isLoading: usersLoading } = useQuery<UserRow[]>({
    queryKey: ["users"],
    queryFn: () => request("/api/users"),
    enabled: isAdmin,
  });

  // The full registry (admin's view of GET /api/teams) — an admin assigning
  // a brand-new user to a team isn't limited to teams they personally belong to.
  const { data: teams } = useQuery<TeamOption[]>({
    queryKey: ["teams"],
    queryFn: () => request("/api/teams"),
    enabled: isAdmin,
  });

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

      <CreateUserForm teams={teams ?? []} onCreated={() => qc.invalidateQueries({ queryKey: ["users"] })} />

      {usersLoading ? (
        <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
          Loading…
        </p>
      ) : (
        <div className="space-y-3">
          {(users ?? []).map((u) => (
            <UserCard key={u.id} user={u} currentUserId={self!.id} allTeams={teams ?? []} />
          ))}
        </div>
      )}
    </div>
  );
}
