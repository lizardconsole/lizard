"use client";

// Shared chrome for every settings tab, and the tab switcher itself — each
// tab is its own route (/settings/connections, /settings/users, ...) rather
// than client-side panel state, so a URL/bookmark lands on the right one
// directly instead of always opening to "connections" and re-clicking.
import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Breadcrumbs } from "@/components/breadcrumbs";

// Teams isn't admin-only: a team manager (see requireTeamManager) can reach
// it too — GET /api/teams scopes the enriched listing to "every team" for an
// admin or "just what I manage" for anyone else, so the page itself renders
// correctly for both without the layout needing to know which one a given
// user is in advance.
const TABS = [
  { value: "connections", label: "Connections", adminOnly: false },
  { value: "users", label: "Users", adminOnly: true },
  { value: "teams", label: "Teams", adminOnly: false },
  { value: "exports", label: "Exports", adminOnly: false },
  { value: "audit", label: "Audit log", adminOnly: true },
] as const;

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { isAdmin, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const active = pathname.split("/")[2] ?? "connections";
  const activeTab = TABS.find((t) => t.value === active);

  // A non-admin landing directly on an admin-only tab (old bookmark, typed
  // URL) gets bounced to the one tab everyone can see, rather than a page
  // whose queries and API calls would all silently 403 in place.
  useRequireAccess(!activeTab?.adminOnly || isAdmin, { loading, fallback: "/settings/connections" });

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Settings" }]} />
      <h1 className="text-xl font-semibold mb-6">Settings</h1>

      <Tabs value={active} onValueChange={(v) => router.push(`/settings/${v}`)} className="w-full">
        <TabsList>
          {TABS.map((t) => (
            <TabsTrigger key={t.value} value={t.value} disabled={t.adminOnly && !isAdmin}>
              {t.label}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>

      <div className="w-full mt-6">{children}</div>
    </div>
  );
}
