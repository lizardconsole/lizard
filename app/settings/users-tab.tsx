"use client";

import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Pencil, X } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { TeamsCombobox } from "@/app/settings/teams-combobox";
import type { TeamOption } from "@/app/settings/team-checkbox-list";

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

async function apiJson(url: string, init?: RequestInit) {
  const res = await fetch(url, {
    headers: { "Content-Type": "application/json" },
    ...init,
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body.error ?? "Request failed");
  return body;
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
  const [name, setName] = useState(user.name ?? "");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>(user.role);
  const [selectedTeams, setSelectedTeams] = useState<TeamOption[]>(user.teams);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const fields: { name?: string | null; password?: string; role?: Role } = {};
      if (name !== (user.name ?? "")) fields.name = name || null;
      if (password) fields.password = password;
      if (role !== user.role) fields.role = role;
      if (Object.keys(fields).length > 0) {
        await apiJson(`/api/users/${user.id}`, { method: "PATCH", body: JSON.stringify(fields) });
      }

      const originalIds = new Set(user.teams.map((t) => t.id));
      const selectedIds = new Set(selectedTeams.map((t) => t.id));
      const added = selectedTeams.filter((t) => !originalIds.has(t.id));
      const removed = user.teams.filter((t) => !selectedIds.has(t.id));
      await Promise.all([
        ...added.map((t) =>
          apiJson(`/api/teams/${t.id}/members`, { method: "POST", body: JSON.stringify({ userId: user.id }) }),
        ),
        ...removed.map((t) =>
          apiJson(`/api/teams/${t.id}/members?userId=${encodeURIComponent(user.id)}`, { method: "DELETE" }),
        ),
      ]);

      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      onDone();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mt-2 space-y-2">
      <div className="grid grid-cols-3 gap-2">
        <div>
          <label className="label">Name</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label">New password</label>
          <Input
            type="password"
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
  const [confirmDelete, setConfirmDelete] = useState(false);

  const patch = useMutation({
    mutationFn: (fields: Partial<{ role: Role; disabled: boolean; password: string }>) =>
      apiJson(`/api/users/${user.id}`, {
        method: "PATCH",
        body: JSON.stringify(fields),
      }),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["users"] }),
  });

  const del = useMutation({
    mutationFn: () => apiJson(`/api/users/${user.id}`, { method: "DELETE" }),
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
                  onClick={() => setConfirmDelete(true)}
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

      <ConfirmDialog
        open={confirmDelete}
        onOpenChange={setConfirmDelete}
        title={`Delete "${user.name || user.email}"?`}
        description="This can't be undone. A user who still owns dashboards or saved views can't be deleted until those are reassigned or removed."
        confirmLabel="Delete user"
        pendingLabel="Deleting…"
        pending={del.isPending}
        onConfirm={() => {
          del.mutate();
          setConfirmDelete(false);
        }}
      />
    </Card>
  );
}

function CreateUserForm({ teams, onCreated }: { teams: TeamOption[]; onCreated: () => void }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("viewer");
  const [selectedTeams, setSelectedTeams] = useState<TeamOption[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const reset = () => {
    setEmail("");
    setName("");
    setPassword("");
    setRole("viewer");
    setSelectedTeams([]);
    setError(null);
    setOpen(false);
  };

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      await apiJson("/api/users", {
        method: "POST",
        body: JSON.stringify({
          email,
          name: name || undefined,
          password,
          role,
          teamIds: selectedTeams.map((t) => t.id),
        }),
      });
      reset();
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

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
          <label className="label">Email *</label>
          <Input type="email" autoFocus value={email} onChange={(e) => setEmail(e.target.value)} />
        </div>
        <div>
          <label className="label">Name (optional)</label>
          <Input value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div>
          <label className="label">Password * (min 8 chars)</label>
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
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
    queryFn: () => apiJson("/api/users"),
    enabled: isAdmin,
  });

  // The full registry (admin's view of GET /api/teams) — an admin assigning
  // a brand-new user to a team isn't limited to teams they personally belong to.
  const { data: teams } = useQuery<TeamOption[]>({
    queryKey: ["teams"],
    queryFn: () => apiJson("/api/teams"),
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
