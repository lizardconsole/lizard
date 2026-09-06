import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import { readClientConfig } from "@/config/read-client";
import { AuthProvider } from "@/components/auth-context";
import { ClientConfigProvider } from "@/config/client";
import { AppShell } from "@/components/app-shell";
import { hydrateAppShell } from "./hydrate-app-shell";

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) {
    const pathname = (await headers()).get("x-pathname") ?? "/";
    redirect(`/login?redirect=${encodeURIComponent(pathname)}`);
  }

  // Not prefetchQuery: every payload hydrateAppShell seeds is a synchronous
  // read of the local metadata DB or of env, so there is nothing to await.
  const qc = new QueryClient();
  hydrateAppShell(qc, user);

  // HydrationBoundary hydrates cache-miss queries during its own render, so
  // the hooks below resolve from memory on their first render.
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
