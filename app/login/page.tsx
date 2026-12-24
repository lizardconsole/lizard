import type { SearchParamsProps } from "@/lib/types/route";
import { Suspense } from "react";
import { redirect } from "next/navigation";
import { authSettings } from "@/config/auth";
import { hasUsers } from "@/lib/auth/store";
import { LoginForm } from "./login-form";

interface LoginSearchParams {
  redirect?: string;
  error?: string;
  signedOut?: string;
}

function ssoStartHref(target: string | undefined): string {
  return target ? `/api/auth/sso/start?redirect=${encodeURIComponent(target)}` : "/api/auth/sso/start";
}

export default async function LoginPage({ searchParams }: SearchParamsProps<LoginSearchParams>) {
  const { redirect: target, error, signedOut } = await searchParams;
  const { mode, sso } = authSettings();
  if (mode === "sso" && !error && !signedOut) redirect(ssoStartHref(target));
  const noAccounts = mode === "password" && !(await hasUsers());

  return (
    <Suspense fallback={null}>
      <LoginForm
        mode={mode}
        providerName={sso?.name ?? ""}
        ssoHref={ssoStartHref(target)}
        error={error ?? null}
        signedOut={!!signedOut}
        noAccounts={noAccounts}
      />
    </Suspense>
  );
}
