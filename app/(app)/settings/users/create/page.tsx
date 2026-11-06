"use client";

import { useId, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { useAsyncSubmit } from "@/hooks/async-submit";
import { useRedirectTarget, withSearchParam } from "@/hooks/redirect";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { request } from "@/lib/request";
import { config } from "@/config/client";

interface CreatedUser {
  id: string;
}

export default function CreateUserPage() {
  const { isAdmin, isTeamManager, loading } = useAuth();
  const router = useRouter();
  const qc = useQueryClient();
  const canCreate = (isAdmin || isTeamManager) && config.auth.mode !== "sso";
  const backHref = useRedirectTarget(isAdmin ? "/settings/users" : "/settings/teams");
  useRequireAccess(canCreate, { loading, fallback: "/settings/teams" });

  const emailId = useId();
  const nameId = useId();
  const passwordId = useId();
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, run } = useAsyncSubmit();

  function submit() {
    return run(async () => {
      const created = await request.post<CreatedUser>("/api/users", { email, name: name || undefined, password });
      qc.invalidateQueries({ queryKey: ["users"] });
      router.push(withSearchParam(backHref, "created", created.id));
    });
  }

  if (loading || !canCreate) return null;

  const canSubmit = !!email && password.length >= 8;

  return (
    <div className="container">
      <div className="space-y-6">
        <h2 className="text-lg font-semibold">New user</h2>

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
          </div>
          <p className="text-[12px]" style={{ color: "var(--muted-foreground)" }}>
            New users can&apos;t access anything until they&apos;re added to a team, from that team&apos;s page.
          </p>

          {error && (
            <p className="text-[12px]" style={{ color: "var(--destructive)" }}>
              {error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" nativeButton={false} render={<Link href={backHref} />}>
              Cancel
            </Button>
            <Button disabled={busy || !canSubmit} onClick={submit}>
              {busy ? "Creating…" : "Create"}
            </Button>
          </div>
        </Card>
      </div>
    </div>
  );
}
