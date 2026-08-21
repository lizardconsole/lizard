import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { QueryClient, HydrationBoundary, dehydrate } from "@tanstack/react-query";
import { currentUser } from "@/lib/auth/session";
import { publicUser } from "@/lib/auth/public-user";
import { readableConnectionIds, canWrite, listTeamRolesForUser } from "@/lib/auth/store";
import { listConnectionOptions } from "@/lib/metadata/store";
import { toConnectionOption } from "@/lib/metadata/connection-option";
import { listDashboardsFor } from "@/lib/metadata/dashboard-list";
import { readFeatureFlags } from "@/lib/flags";
import { ME_QUERY_KEY, connectionListKey, dashboardListKey } from "@/lib/query-keys";
import { AuthProvider } from "@/components/auth-context";
import { FeatureFlagsProvider } from "@/components/feature-flags";
import { AppShell } from "@/components/app-shell";
import { DEFAULT_CONNECTION_PAGE, MAX_PINNED_DASHBOARDS } from "@/config";

// The sidebar asks for one more than it shows, to render a "+N more" link.
const PINNED_PAGE = MAX_PINNED_DASHBOARDS + 1;

export default async function AuthenticatedLayout({ children }: { children: React.ReactNode }) {
  const user = await currentUser();
  if (!user) {
    const pathname = (await headers()).get("x-pathname") ?? "/";
    redirect(`/login?redirect=${encodeURIComponent(pathname)}`);
  }

  const readable = readableConnectionIds(user);
  const { rows } = listConnectionOptions({ readable, limit: DEFAULT_CONNECTION_PAGE });

  // Not prefetchQuery: every payload here is a synchronous read of the local
  // metadata DB or of env, so there is nothing to await.
  const qc = new QueryClient();
  qc.setQueryData(ME_QUERY_KEY, { user: publicUser(user, listTeamRolesForUser(user.id)) });
  qc.setQueryData(
    connectionListKey("", [], DEFAULT_CONNECTION_PAGE),
    rows.map((c) => toConnectionOption(c, canWrite(user, c.id))),
  );
  // The sidebar renders on every page, so its pinned list was a round trip on
  // every cold load.
  qc.setQueryData(
    dashboardListKey("", PINNED_PAGE, true),
    listDashboardsFor(user, { limit: PINNED_PAGE, pinnedOnly: true }).rows,
  );

  // HydrationBoundary hydrates cache-miss queries during its own render, so
  // the hooks below resolve from memory on their first render.
  return (
    <HydrationBoundary state={dehydrate(qc)}>
      <FeatureFlagsProvider value={readFeatureFlags()}>
        <AuthProvider>
          <AppShell>{children}</AppShell>
        </AuthProvider>
      </FeatureFlagsProvider>
    </HydrationBoundary>
  );
}
