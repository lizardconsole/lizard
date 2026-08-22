"use client";

import { useState } from "react";
import { Check, LogOut, Users } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/ui/button";
import { Button as AsyncButton } from "@/components/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { useConfirm } from "@/hooks/alert";
import { request } from "@/lib/api-client";

interface MyTeam {
  id: string;
  name: string;
  tags: string[];
  managers: { id: string; name: string | null; email: string }[];
  myRole: "reader" | "editor" | "manager";
}

function SettingsRow({
  label,
  description,
  children,
}: {
  label: string;
  description?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="grid grid-cols-1 gap-3 border-t py-6 first:border-t-0 first:pt-0 last:pb-0 sm:grid-cols-[200px_1fr] sm:gap-8"
      style={{ borderColor: "var(--border)" }}
    >
      <div>
        <p className="text-[13.5px] font-medium">{label}</p>
        {description && (
          <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--muted-foreground)" }}>
            {description}
          </p>
        )}
      </div>
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export default function ProfilePage() {
  const { user, refresh } = useAuth();
  const qc = useQueryClient();

  const [name, setName] = useState(user?.name ?? "");
  const [nameSuccess, setNameSuccess] = useState(false);

  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [passwordSuccess, setPasswordSuccess] = useState(false);

  const nameMutation = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to update");
      return body;
    },
    onSuccess: () => {
      setNameSuccess(true);
      setTimeout(() => setNameSuccess(false), 3000);
      refresh();
      qc.invalidateQueries({ queryKey: ["me"] });
    },
  });

  const passwordMutation = useMutation({
    mutationFn: async () => {
      if (newPassword !== confirmPassword) throw new Error("Passwords do not match");
      const res = await fetch("/api/auth/me", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error ?? "Failed to update");
      return body;
    },
    onSuccess: () => {
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPasswordSuccess(true);
      setTimeout(() => setPasswordSuccess(false), 3000);
    },
  });

  const { data: teams, isPending: teamsPending } = useQuery<MyTeam[]>({
    queryKey: ["me", "teams"],
    queryFn: () => request<MyTeam[]>("/api/teams", { params: { mine: 1 } }),
    enabled: !!user,
  });

  const confirmLeave = useConfirm({
    description: "You'll lose access to this team's shared connections and dashboards. A manager can re-add you later.",
    confirmLabel: "Leave team",
  });

  async function leaveTeam(team: MyTeam) {
    if (!(await confirmLeave(`Leave "${team.name}"?`))) return;
    await request.del(`/api/teams/${team.id}/members/me`);
    qc.invalidateQueries({ queryKey: ["me", "teams"] });
  }

  if (!user) return null;

  return (
    <div className="container mx-auto max-w-3xl">
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Profile" }]} />

      <div className="flex items-center gap-4 mb-6">
        <div
          className="flex size-14 shrink-0 items-center justify-center rounded-full text-lg font-semibold"
          style={{ background: "var(--primary)", color: "var(--primary-foreground)" }}
        >
          {(user.name || user.email).slice(0, 1).toUpperCase()}
        </div>
        <div className="min-w-0">
          <h1 className="text-xl font-semibold truncate">{user.name || user.email}</h1>
          <p className="text-[13px] truncate" style={{ color: "var(--muted-foreground)" }}>
            {user.email} · <span className="capitalize">{user.role}</span>
          </p>
        </div>
      </div>

      <Card className="mb-4">
        <CardContent>
          <SettingsRow label="Display name" description="How your name appears across Lizard.">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                nameMutation.mutate();
              }}
              className="space-y-2.5"
            >
              <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Your name" />
              {nameMutation.error && (
                <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
                  {(nameMutation.error as Error).message}
                </p>
              )}
              <div className="flex items-center justify-end gap-3">
                {nameSuccess && (
                  <span className="inline-flex items-center gap-1 text-[12px]" style={{ color: "var(--success)" }}>
                    Saved <Check className="size-3.5" />
                  </span>
                )}
                <Button type="submit" size="sm" disabled={nameMutation.isPending}>
                  {nameMutation.isPending ? "Saving…" : "Save"}
                </Button>
              </div>
            </form>
          </SettingsRow>
        </CardContent>
      </Card>

      <Card className="mb-4">
        <CardContent>
          <SettingsRow label="Password" description="Change your sign-in password.">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                passwordMutation.mutate();
              }}
              className="space-y-2.5"
            >
              <Input
                type="password"
                value={currentPassword}
                onChange={(e) => setCurrentPassword(e.target.value)}
                autoComplete="current-password"
                placeholder="Current password"
              />
              <Input
                type="password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="New password (min. 8 characters)"
              />
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                autoComplete="new-password"
                placeholder="Confirm new password"
              />
              {passwordMutation.error && (
                <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
                  {(passwordMutation.error as Error).message}
                </p>
              )}
              <div className="flex items-center justify-end gap-3">
                {passwordSuccess && (
                  <span className="inline-flex items-center gap-1 text-[12px]" style={{ color: "var(--success)" }}>
                    Updated <Check className="size-3.5" />
                  </span>
                )}
                <Button
                  type="submit"
                  size="sm"
                  disabled={passwordMutation.isPending || !currentPassword || !newPassword || !confirmPassword}
                >
                  {passwordMutation.isPending ? "Updating…" : "Update password"}
                </Button>
              </div>
            </form>
          </SettingsRow>
        </CardContent>
      </Card>

      <Card>
        <CardContent>
          <div className="mb-4">
            <p className="text-[13.5px] font-medium">Teams</p>
            <p className="text-[12.5px] mt-1 leading-relaxed" style={{ color: "var(--muted-foreground)" }}>
              Teams you belong to, and who manages them.
            </p>
          </div>
          {teamsPending ? (
            <p className="text-[13px]" style={{ color: "var(--muted-foreground)" }}>
              Loading…
            </p>
          ) : !teams?.length ? (
            <p className="text-[13px]" style={{ color: "var(--muted-foreground-faint)" }}>
              You&apos;re not on any teams yet.
            </p>
          ) : (
            <div className="space-y-2">
              {teams.map((team) => (
                <div
                  key={team.id}
                  className="flex items-center gap-3 rounded-lg border px-3 py-2.5"
                  style={{ borderColor: "var(--input)" }}
                >
                  <div
                    className="flex size-8 shrink-0 items-center justify-center rounded-full"
                    style={{ background: "var(--muted)" }}
                  >
                    <Users className="size-3.5" style={{ color: "var(--muted-foreground)" }} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-[13px] font-medium truncate">{team.name}</span>
                      {/* Always shown, not just for manager: reader vs editor
                          is the difference between "can view this team's
                          connections" and "can also write to them" — worth
                          seeing at a glance here too. */}
                      <Badge variant={team.myRole === "manager" ? "secondary" : "outline"}>
                        {team.myRole === "manager" ? "Manager" : team.myRole === "editor" ? "Editor" : "Reader"}
                      </Badge>
                      {team.tags.map((t) => (
                        <Badge key={t} variant="outline">
                          {t}
                        </Badge>
                      ))}
                    </div>
                    <p className="text-[12px] truncate" style={{ color: "var(--muted-foreground-faint)" }}>
                      {team.managers.length > 0
                        ? `Managed by ${team.managers.map((m) => m.name || m.email).join(", ")}`
                        : "No managers"}
                    </p>
                  </div>
                  <AsyncButton
                    variant="ghost"
                    size="sm"
                    className="hover:text-destructive"
                    onClick={() => leaveTeam(team)}
                  >
                    <LogOut className="size-3.5" /> Leave
                  </AsyncButton>
                </div>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
