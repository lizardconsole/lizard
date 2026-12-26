"use client";

import type { AuthMode } from "@/config/auth";
import { useId, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { request } from "@/lib/request";
import type { AuthUser } from "@/components/auth-context";
import { useRedirect } from "@/hooks/redirect";

interface AuthResponse {
  user: AuthUser;
}

interface ErrorTextProps {
  message: string | null;
}

function ErrorText({ message }: ErrorTextProps) {
  if (!message) return null;
  return <p className="mt-3 text-[13px] text-destructive">{message}</p>;
}

interface SSOButtonProps {
  href: string;
  providerName: string;
  variant: "default" | "secondary";
}

function SSOButton({ href, providerName, variant }: SSOButtonProps) {
  return (
    <Button variant={variant} className="w-full justify-center" nativeButton={false} render={<a href={href} />}>
      <KeyRound />
      Continue with {providerName}
    </Button>
  );
}

interface PasswordFormProps {
  initialError: string | null;
  noAccounts: boolean;
}

function PasswordForm({ initialError, noAccounts }: PasswordFormProps) {
  const qc = useQueryClient();
  const redirect = useRedirect();

  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const { user } = await request.post<AuthResponse>("/api/auth/login", { email, password });
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.setQueryData(["me"], { user });
      await redirect("/");
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <p className="text-[13px] mb-6 text-muted-foreground">Sign in to your data console.</p>

      {noAccounts && (
        <p className="mb-4 rounded-md border bg-muted px-3 py-2 text-[13px] text-muted-foreground">
          No accounts yet. Set <code>LIZARD_ADMIN_PASSWORD</code> and restart Lizard to create the admin account{" "}
          <code>LIZARD_ADMIN_EMAIL</code> (default <code>admin@lizard.local</code>).
        </p>
      )}

      <div className="space-y-3">
        <div>
          <label className="label" htmlFor={`${id}-email`}>
            Email
          </label>
          <Input
            id={`${id}-email`}
            type="email"
            autoFocus
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
        <div>
          <label className="label" htmlFor={`${id}-password`}>
            Password
          </label>
          <Input
            id={`${id}-password`}
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && submit()}
          />
        </div>
      </div>

      <ErrorText message={error} />

      <Button className="w-full justify-center mt-5" disabled={busy || !email || !password} onClick={submit}>
        {busy && <Loader2 className="animate-spin" />}
        Sign in
      </Button>
    </>
  );
}

interface SSOOnlyProps {
  providerName: string;
  ssoHref: string;
  error: string | null;
  signedOut: boolean;
}

function SSOOnly({ providerName, ssoHref, error, signedOut }: SSOOnlyProps) {
  return (
    <>
      <p className="text-[13px] mb-6 text-muted-foreground">
        {signedOut && !error ? "You're signed out." : `Sign in with ${providerName} to continue.`}
      </p>
      <SSOButton href={ssoHref} providerName={providerName} variant="default" />
      <ErrorText message={error} />
    </>
  );
}

export interface LoginFormProps {
  mode: AuthMode;
  providerName: string;
  ssoHref: string;
  error: string | null;
  signedOut: boolean;
  noAccounts: boolean;
}

export function LoginForm({ mode, providerName, ssoHref, error, signedOut, noAccounts }: LoginFormProps) {
  return (
    <div className="h-screen flex items-center justify-center px-4 bg-background">
      <div className="panel p-7 w-95 max-w-full">
        <div className="flex items-center gap-2 mb-1">
          <img src="/icon-64.png" alt="" width={24} height={24} />
          <span className="text-lg font-semibold tracking-tight">Lizard</span>
        </div>

        {mode === "sso" ? (
          <SSOOnly providerName={providerName} ssoHref={ssoHref} error={error} signedOut={signedOut} />
        ) : (
          <>
            <PasswordForm initialError={error} noAccounts={noAccounts} />
            {mode === "hybrid" && (
              <>
                <div className="my-4 flex items-center gap-3 text-[12px] text-muted-foreground-faint">
                  <span className="h-px flex-1 bg-border" />
                  or
                  <span className="h-px flex-1 bg-border" />
                </div>
                <SSOButton href={ssoHref} providerName={providerName} variant="secondary" />
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
