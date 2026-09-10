"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { useAsyncSubmit } from "@/hooks/use-async-submit";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { DataSelect } from "@/components/ui/data-select";
import { request } from "@/lib/request";
import { ROLE_OPTIONS, TeamMembershipsEditor, type Role, type TeamMembershipSummary } from "../../users-tab";
import { ROLE_OPTIONS as TEAM_ROLE_OPTIONS, type TeamMemberRole } from "../../team-members-modal";

interface ManagedTeam {
  id: string;
  name: string;
}

interface CreatedUser {
  id: string;
  email: string;
}

export default function CreateUserPage() {
  const { isAdmin, isManager, loading } = useAuth();
  useRequireAccess(isManager, { loading, fallback: "/settings/connections" });

  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [role, setRole] = useState<Role>("user");
  const [selectedTeams, setSelectedTeams] = useState<TeamMembershipSummary[]>([]);
  const [managerTeamId, setManagerTeamId] = useState<string | null>(null);
  const [managerTeamRole, setManagerTeamRole] = useState<TeamMemberRole>("reader");
  const [created, setCreated] = useState<CreatedUser | null>(null);
  const { busy, error, setError, run } = useAsyncSubmit();

  const { data: managedTeams = [] } = useQuery<ManagedTeam[]>({
    queryKey: ["teams", "managed-by-me"],
    queryFn: ({ signal }) =>
      request.page<ManagedTeam>("/api/teams", { params: { pageSize: 100 }, signal }).then((r) => r.rows),
    enabled: !isAdmin,
  });

  function reset() {
    setEmail("");
    setName("");
    setPassword("");
    setRole("user");
    setSelectedTeams([]);
    setManagerTeamId(null);
    setManagerTeamRole("reader");
    setError(null);
    setCreated(null);
  }

  function submit() {
    return run(async () => {
      const teams = isAdmin
        ? selectedTeams.map((t) => ({ id: t.id, role: t.role }))
        : managerTeamId
          ? [{ id: managerTeamId, role: managerTeamRole }]
          : [];
      const user = await request.post<CreatedUser>("/api/users", {
        email,
        name: name || undefined,
        password,
        role: isAdmin ? role : "user",
        teams,
      });
      setCreated(user);
    });
  }

  if (loading || !isManager) return null;

  const canSubmit = !!email && password.length >= 8 && (isAdmin || !!managerTeamId);

  return (
    <div className="container">
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">New user</h2>

        {created ? (
          <Card className="p-4 space-y-3">
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              User{" "}
              <span className="font-medium" style={{ color: "var(--foreground)" }}>
                {created.email}
              </span>{" "}
              created.
            </p>
            <div className="flex justify-end gap-2">
              <Button variant="secondary" onClick={reset}>
                Create another
              </Button>
              <Button nativeButton={false} render={<Link href={isAdmin ? "/settings/users" : "/settings/teams"} />}>
                Done
              </Button>
            </div>
          </Card>
        ) : (
          <Card className="p-4 space-y-3">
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
              {isAdmin && (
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
              )}
            </div>

            {isAdmin ? (
              role === "user" && (
                <div>
                  <label className="label">Teams</label>
                  <TeamMembershipsEditor value={selectedTeams} onChange={setSelectedTeams} />
                </div>
              )
            ) : (
              <div className="grid sm:grid-cols-2 gap-3">
                <div>
                  <label className="label">Team</label>
                  <DataSelect
                    items={managedTeams}
                    value={managedTeams.find((t) => t.id === managerTeamId) ?? null}
                    onChange={(t) => setManagerTeamId(t?.id ?? null)}
                    getValue={(t) => t.id}
                    getLabel={(t) => t.name}
                    placeholder="Choose a team you manage"
                    className="w-full"
                  />
                </div>
                <div>
                  <label className="label">Role on this team</label>
                  <DataSelect
                    items={TEAM_ROLE_OPTIONS}
                    value={TEAM_ROLE_OPTIONS.find((o) => o.value === managerTeamRole) ?? null}
                    onChange={(o) => o && setManagerTeamRole(o.value)}
                    className="w-full"
                  />
                </div>
              </div>
            )}

            {error && (
              <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
                {error}
              </p>
            )}
            <div className="flex justify-end gap-2">
              <Button
                variant="secondary"
                nativeButton={false}
                render={<Link href={isAdmin ? "/settings/users" : "/settings/teams"} />}
              >
                Cancel
              </Button>
              <Button disabled={busy || !canSubmit} onClick={submit}>
                {busy ? "Creating…" : "Create user"}
              </Button>
            </div>
          </Card>
        )}
      </div>
    </div>
  );
}
