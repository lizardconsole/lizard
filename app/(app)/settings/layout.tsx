"use client";

import { usePathname, useRouter } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/use-require-access";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Database, Download, ScrollText, User, Users } from "lucide-react";

const TABS = [
  { value: "connections", label: "Connections", icon: Database, adminOnly: false, managerOnly: false },
  { value: "users", label: "Users", icon: User, adminOnly: true, managerOnly: false },
  { value: "teams", label: "Teams", icon: Users, adminOnly: false, managerOnly: false },
  { value: "exports", label: "Exports", icon: Download, adminOnly: false, managerOnly: false },
  { value: "audit", label: "Audit log", icon: ScrollText, adminOnly: false, managerOnly: true },
] as const;

export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  const { isAdmin, isManager, loading } = useAuth();
  const pathname = usePathname();
  const router = useRouter();
  const active = pathname.split("/")[2] ?? "connections";
  const activeTab = TABS.find((t) => t.value === active);
  const allowed = (t: (typeof TABS)[number]) => (!t.adminOnly || isAdmin) && (!t.managerOnly || isManager);

  useRequireAccess(!activeTab || allowed(activeTab), { loading, fallback: "/settings/connections" });

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-4" items={[{ label: "Home", link: "/" }, { label: "Settings" }]} />
      <Tabs value={active} onValueChange={(v) => router.push(`/settings/${v}`)} className="max-w-full">
        <div className="max-w-full overflow-x-auto overflow-y-hidden scrollbar-thin">
          <TabsList className="w-max min-w-max">
            {TABS.map((t) => (
              <TabsTrigger key={t.value} value={t.value} disabled={!allowed(t)} className="flex-none">
                <t.icon className="size-3.5" /> {t.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>
      </Tabs>
      <div className="w-full mt-6">{children}</div>
    </div>
  );
}
