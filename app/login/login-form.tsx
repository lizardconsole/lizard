"use client";

import type { AuthMode } from "@/config/auth";
import { useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { KeyRound, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { request } from "@/lib/request";
import type { AuthUser } from "@/components/auth-context";
import { useRedirect } from "@/hooks/redirect";

interface SetupStatus {
  needsSetup: boolean;
}

interface AuthResponse {
  user: AuthUser;
}

interface ErrorTextProps {
  message: string | null;
}

function ErrorText({ message }: ErrorTextProps) {
  if (!message) return null;
  return (
    <p className="mt-3 text-[13px]" style={{ color: "var(--destructive)" }}>
      {message}
    </p>
  );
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
}

function PasswordForm({ initialError }: PasswordFormProps) {
  const qc = useQueryClient();
  const redirect = useRedirect();
  const { data: setup } = useQuery<SetupStatus>({
    queryKey: ["needs-setup"],
    queryFn: () => request("/api/auth/setup"),
  });
  const needsSetup = setup?.needsSetup;

  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(initialError);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const endpoint = needsSetup ? "/api/auth/setup" : "/api/auth/login";
      const { user } = await request.post<AuthResponse>(endpoint, needsSetup ? { email, password, name } : { email, password });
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
      <p className="text-[13px] mb-6" style={{ color: "var(--muted-foreground)" }}>
        {needsSetup ? "Create the first admin account to get started." : "Sign in to your data console."}
      </p>

      <div className="space-y-3">
        {needsSetup && (
          <div>
            <label className="label" htmlFor={`${id}-name`}>
              Name (optional)
            </label>
            <Input id={`${id}-name`} value={name} onChange={(e) => setName(e.target.value)} />
          </div>
        )}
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
            Password{needsSetup && " (min 8 characters)"}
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
        {needsSetup ? "Create admin & sign in" : "Sign in"}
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
      <p className="text-[13px] mb-6" style={{ color: "var(--muted-foreground)" }}>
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
}

export function LoginForm({ mode, providerName, ssoHref, error, signedOut }: LoginFormProps) {
  return (
    <div className="h-screen flex items-center justify-center px-4" style={{ background: "var(--background)" }}>
      <div className="panel p-7 w-95 max-w-full">
        <div className="flex items-center gap-2 mb-1">
          <img src="/icon-64.png" alt="" width={24} height={24} />
          <span className="text-lg font-semibold tracking-tight">Lizard</span>
        </div>

        {mode === "sso" ? (
          <SSOOnly providerName={providerName} ssoHref={ssoHref} error={error} signedOut={signedOut} />
        ) : (
          <>
            <PasswordForm initialError={error} />
            {mode === "hybrid" && (
              <>
                <div className="my-4 flex items-center gap-3 text-[12px]" style={{ color: "var(--muted-foreground-faint)" }}>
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
