import type { ChildrenProps } from "@/lib/types";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import { readClientConfig } from "@/config/read-client";
import { AuthProvider } from "@/components/auth-context";
import { ClientConfigProvider } from "@/config/client";
import { AppShell } from "@/components/app-shell";
import { hydrateAppShell } from "./hydrate-app-shell";

export default async function AuthenticatedLayout({ children }: ChildrenProps) {
  const user = await currentUser();
  if (!user) {
    const pathname = (await headers()).get("x-pathname") ?? "/";
    redirect(`/login?redirect=${encodeURIComponent(pathname)}`);
  }

  const qc = new QueryClient();
  await hydrateAppShell(qc, user);

  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <ClientConfigProvider value={readClientConfig()}>
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </ClientConfigProvider>
    </HydrationBoundary>
  );
}
