"use client";

import type { IdParams } from "@/lib/types/route";
import { useId, useState } from "react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useAsyncSubmit } from "@/hooks/async-submit";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { request } from "@/lib/request";
import { ROLE_OPTIONS, TeamMembershipsEditor, type Role, type TeamMembershipSummary, type UserRow } from "../../../users-tab";
import { UserAvatar } from "../../../user-combobox";

interface UserEditFields {
  name?: string | null;
  password?: string;
  role?: Role;
}

export default function EditUserPage() {
  const { id } = useParams<IdParams>();
  const { isAdmin, loading } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  useRequireAccess(isAdmin, { loading, fallback: "/settings/users" });

  const nameId = useId();
  const passwordId = useId();

  const { data: user, isLoading } = useQuery<UserRow>({
    queryKey: ["users", "byId", id],
    queryFn: ({ signal }) => request<UserRow>(`/api/users/${id}`, { signal }),
    enabled: isAdmin,
  });

  const [seeded, setSeeded] = useState<UserRow | null>(null);
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [selectedTeams, setSelectedTeams] = useState<TeamMembershipSummary[]>([]);
  const { busy, error, run } = useAsyncSubmit();

  if (user && seeded !== user) {
    setSeeded(user);
    setName(user.name ?? "");
    setRole(user.role);
    setSelectedTeams(user.teams);
  }

  function submit() {
    return run(async () => {
      if (!seeded) return;
      const fields: UserEditFields = {};
      if (name !== (seeded.name ?? "")) fields.name = name || null;
      if (password) fields.password = password;
      if (role !== seeded.role) fields.role = role;
      if (Object.keys(fields).length > 0) {
        await request.patch(`/api/users/${id}`, fields);
      }

      const originalById = new Map(seeded.teams.map((t) => [t.id, t]));
      const selectedIds = new Set(selectedTeams.map((t) => t.id));
      const added = selectedTeams.filter((t) => !originalById.has(t.id));
      const removed = seeded.teams.filter((t) => !selectedIds.has(t.id));
      const roleChanged = selectedTeams.filter((t) => {
        const original = originalById.get(t.id);
        return !!original && original.role !== t.role;
      });
      await Promise.all([
        ...added.map(async (t) => {
          await request.post(`/api/teams/${t.id}/members`, { userId: id });
          if (t.role !== "reader") {
            await request.patch(`/api/teams/${t.id}/members`, { userId: id, role: t.role });
          }
        }),
        ...removed.map((t) => request.del(`/api/teams/${t.id}/members?userId=${encodeURIComponent(id)}`)),
        ...roleChanged.map((t) => request.patch(`/api/teams/${t.id}/members`, { userId: id, role: t.role })),
      ]);

      qc.invalidateQueries({ queryKey: ["users"] });
      qc.invalidateQueries({ queryKey: ["teams"] });
      router.push("/settings/users");
    });
  }

  if (loading || !isAdmin) return null;

  return (
    <div className="container">
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">Edit user</h2>

        {isLoading || !seeded ? (
          <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
            Loading…
          </p>
        ) : (
          <Card className="p-4 space-y-3">
            <div className="flex items-center gap-2">
              <UserAvatar user={seeded} />
              <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
                {seeded.email}
              </p>
            </div>
            <div className="grid sm:grid-cols-3 gap-3">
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
            <div className="flex justify-end gap-2">
              <Button variant="secondary" nativeButton={false} render={<Link href="/settings/users" />}>
                Cancel
              </Button>
              <Button disabled={busy || (password.length > 0 && password.length < 8)} onClick={submit}>
                {busy ? "Saving…" : "Save changes"}
              </Button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
