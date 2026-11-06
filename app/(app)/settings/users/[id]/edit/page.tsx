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
import { request } from "@/lib/request";
import { config } from "@/config/client";
import { canSetPasswords, membershipManagedBySSO } from "@/lib/auth/membership";
import type { UserRow } from "../../../users-tab";
import { UserAvatar } from "../../../user-combobox";

interface UserEditFields {
  name?: string | null;
  password?: string;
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
  const { busy, error, run } = useAsyncSubmit();

  if (user && seeded !== user) {
    setSeeded(user);
    setName(user.name ?? "");
  }

  function submit() {
    return run(async () => {
      if (!seeded) return;
      const fields: UserEditFields = {};
      if (name !== (seeded.name ?? "")) fields.name = name || null;
      if (password) fields.password = password;
      if (Object.keys(fields).length > 0) {
        await request.patch(`/api/users/${id}`, fields);
      }
      qc.invalidateQueries({ queryKey: ["users"] });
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
            <div className="grid sm:grid-cols-2 gap-3">
              <div>
                <label className="label" htmlFor={nameId}>
                  Name
                </label>
                <Input id={nameId} name="name" value={name} onChange={(e) => setName(e.target.value)} />
              </div>
              {!canSetPasswords(config.auth.mode) ? (
                <div>
                  <label className="label">Sign-in</label>
                  <p className="text-[12.5px] pt-1.5" style={{ color: "var(--muted-foreground)" }}>
                    Single sign-on; no Lizard password.
                  </p>
                </div>
              ) : (
                <div>
                  <label className="label" htmlFor={passwordId}>
                    New password
                  </label>
                  <Input
                    id={passwordId}
                    name="new-password"
                    type="password"
                    autoComplete="new-password"
                    placeholder={seeded.hasPassword ? "leave blank to keep current" : "none yet — signs in with SSO"}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                  />
                </div>
              )}
            </div>
            <div>
              <label className="label">Teams</label>
              {seeded.teams.length === 0 ? (
                <p className="text-[12.5px]" style={{ color: "var(--muted-foreground)" }}>
                  Not in any team yet. Add this user from a team&apos;s page.
                </p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {seeded.teams.map((t) => (
                    <li key={t.id}>
                      <Link href={`/settings/teams/${t.id}`} className="tag hover:underline">
                        {t.label}
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              <p className="text-[11.5px] mt-1.5" style={{ color: "var(--muted-foreground-faint)" }}>
                {membershipManagedBySSO(config.auth.mode, seeded)
                  ? "Teams come from the identity provider's roles and update at each sign-in."
                  : "Team membership is managed on each team's page."}
              </p>
            </div>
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
