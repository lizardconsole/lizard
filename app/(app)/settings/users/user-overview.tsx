"use client";

import Link from "next/link";
import { formatDistanceToNow } from "date-fns";
import { Pencil } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { Button } from "@/components/button";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { ADMIN_TEAM } from "@/lib/auth/admin-team";
import { useDeleteUser, useToggleUser, type UserDetail } from "../hooks";
import { UserAvatar } from "../user-combobox";

function signInMethods({ sso, hasPassword }: UserDetail): string {
  if (sso && hasPassword) return "Signs in with single sign-on or a password";
  return sso ? "Signs in with single sign-on" : "Signs in with a password";
}

function lastSignIn({ lastSignInAt }: UserDetail): string {
  if (!lastSignInAt) return "No sign-in recorded yet";
  return `Last signed in ${formatDistanceToNow(new Date(lastSignInAt), { addSuffix: true })}`;
}

interface UserOverviewProps {
  user: UserDetail;
}

export function UserOverview({ user }: UserOverviewProps) {
  const { user: self, isAdmin } = useAuth();
  const toggle = useToggleUser(user);
  const deleteUser = useDeleteUser(user, { redirectTo: "/settings/users" });

  return (
    <Card className="p-5 gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <UserAvatar user={user} size="lg" />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="truncate text-lg font-semibold">{user.name || user.email}</h2>
            {user.isAdmin && <Badge variant="secondary">Admin</Badge>}
            {user.disabled && <Badge variant="destructive">Disabled</Badge>}
          </div>
          {user.name && <p className="truncate text-sm text-muted-foreground">{user.email}</p>}
        </div>
        {isAdmin && user.id !== self?.id && (
          <div className="flex shrink-0 items-center gap-2">
            <Button
              variant="outline"
              size="sm"
              icon={Pencil}
              nativeButton={false}
              render={<Link href={`/settings/users/${user.id}/edit`} />}
            >
              Edit
            </Button>
            <Button variant="outline" size="sm" disabled={toggle.isPending} onClick={() => toggle.mutate()}>
              {user.disabled ? "Enable" : "Disable"}
            </Button>
            <Button variant="destructive" size="sm" onClick={deleteUser}>
              Delete
            </Button>
          </div>
        )}
      </div>
      {toggle.error && <p className="text-xs text-destructive">{toggle.error.message}</p>}
      <p className="text-xs text-muted-foreground">
        {signInMethods(user)} · {lastSignIn(user)}
      </p>
      <div>
        <h3 className="label">Teams</h3>
        {user.teams.length === 0 && <p className="text-xs text-muted-foreground">Not in any team, so there is nothing to access yet.</p>}
        <ul className="flex flex-wrap gap-1.5">
          {user.teams.map((t) => (
            <li key={t.id}>
              <Link href={`/settings/teams/${t.id}`} className="tag hover:underline">
                {t.name === ADMIN_TEAM ? t.label : `${t.label} · ${t.role}`}
              </Link>
            </li>
          ))}
        </ul>
      </div>
    </Card>
  );
}
