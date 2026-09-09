"use client";

import { Suspense, useId, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { request } from "@/lib/request";
import type { AuthUser } from "@/components/auth-context";

// Only accept a same-origin relative path — anything else (protocol-relative
// "//evil.com", absolute URLs) is an open-redirect vector, so fall back home.
function safeRedirectTarget(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//")) return "/";
  return raw;
}

// useSearchParams() bails the whole tree up to the nearest Suspense boundary
// out of prerendering, so it's isolated here rather than in the page export.
function LoginForm() {
  const router = useRouter();
  const qc = useQueryClient();
  const redirectTarget = safeRedirectTarget(useSearchParams().get("redirect"));
  const { data: setup } = useQuery<{ needsSetup: boolean }>({
    queryKey: ["needs-setup"],
    queryFn: () => request("/api/auth/setup"),
  });
  const needsSetup = setup?.needsSetup;

  const id = useId();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    setBusy(true);
    setError(null);
    try {
      const endpoint = needsSetup ? "/api/auth/setup" : "/api/auth/login";
      const { user } = await request.post<{ user: AuthUser }>(
        endpoint,
        needsSetup ? { email, password, name } : { email, password },
      );
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== "me" });
      qc.setQueryData(["me"], { user });
      router.replace(redirectTarget);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-screen flex items-center justify-center px-4" style={{ background: "var(--background)" }}>
      <div className="panel p-7 w-95 max-w-full">
        <div className="flex items-center gap-2 mb-1">
          {/* eslint-disable-next-line @next/next/no-img-element -- static asset, no next/image benefit */}
          <img src="/icon-64.png" alt="" width={24} height={24} />
          <span className="text-lg font-semibold tracking-tight">Lizard</span>
        </div>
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

        {error && (
          <p className="mt-3 text-[13px]" style={{ color: "var(--destructive)" }}>
            {error}
          </p>
        )}

        <Button
          className="w-full justify-center mt-5"

          disabled={busy || !email || !password}
          onClick={submit}
        >
          {busy ? "…" : needsSetup ? "Create admin & sign in" : "Sign in"}
        </Button>
      </div>
    </div>
  );
}

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginForm />
    </Suspense>
  );
}
