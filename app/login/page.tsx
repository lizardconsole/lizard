"use client";

import { Suspense, useId, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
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

function LoginForm() {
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
  const [error, setError] = useState<string | null>(null);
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
    <div className="h-screen flex items-center justify-center px-4" style={{ background: "var(--background)" }}>
      <div className="panel p-7 w-95 max-w-full">
        <div className="flex items-center gap-2 mb-1">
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

        <Button className="w-full justify-center mt-5" disabled={busy || !email || !password} onClick={submit}>
          {busy && <Loader2 className="animate-spin" />}
          {needsSetup ? "Create admin & sign in" : "Sign in"}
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
