"use client";

import { usePermission } from "@/hooks/permission";
import type { BreadcrumbItem } from "@/components/breadcrumbs";
import type { ChildrenProps } from "@/lib/types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Database, DatabaseBackup, Eraser, ScrollText, User, Users } from "lucide-react";
import { config } from "@/config/client";
import { useConnection } from "./use-connection";

const TABS = [
  { value: "connections", label: "Connections", icon: Database, adminOnly: false, managerOnly: false },
  { value: "users", label: "Users", icon: User, adminOnly: true, managerOnly: false },
  { value: "teams", label: "Teams", icon: Users, adminOnly: false, managerOnly: false },
  { value: "audit", label: "Audit log", icon: ScrollText, adminOnly: false, managerOnly: true },
  { value: "cleanup", label: "Cleanup", icon: Eraser, adminOnly: true, managerOnly: false },
  { value: "backup", label: "Backup", icon: DatabaseBackup, adminOnly: true, managerOnly: false, feature: "backup" },
] as const;

type SettingsTab = (typeof TABS)[number];

const SEGMENT_LABELS: Record<string, string> = {
  connections: "Connections",
  users: "Users",
  teams: "Teams",
  audit: "Audit log",
  cleanup: "Cleanup",
  backup: "Backup",
  create: "New",
  edit: "Edit",
  doctor: "AI doctor",
};

function isOpaqueId(segment: string): boolean {
  return /^[0-9a-f-]{16,}$/i.test(segment) || segment.length > 24;
}

function humanize(segment: string): string {
  return segment.replace(/[-_]/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function breadcrumbItems(segments: string[], idLabels: Record<number, string> = {}): BreadcrumbItem[] {
  const items: BreadcrumbItem[] = [
    { label: "Home", link: "/" },
    { label: "Settings", link: "/settings/connections" },
  ];
  let path = "";
  segments.forEach((segment, i) => {
    path += `/${segment}`;
    if (isOpaqueId(segment)) {
      if (idLabels[i]) items.push({ label: idLabels[i], link: `/settings${path}` });
      return;
    }
    items.push({ label: SEGMENT_LABELS[segment] ?? humanize(segment), link: `/settings${path}` });
  });
  return items;
}

export default function SettingsLayout({ children }: ChildrenProps) {
  const { isAdmin, loading } = useAuth();
  const { canManage } = usePermission();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean).slice(1);
  const active = segments[0] ?? "connections";
  const activeTab = TABS.find((t) => t.value === active);
  function featureEnabled(t: SettingsTab): boolean {
    return !("feature" in t) || config.features[t.feature];
  }
  function allowed(t: SettingsTab): boolean {
    if (!featureEnabled(t)) return false;
    if (t.adminOnly && !isAdmin) return false;
    if (t.managerOnly && !canManage) return false;
    return true;
  }
  const isUsersCreateRoute = active === "users" && segments[1] === "create";
  const routeAllowed = !activeTab || (activeTab.value === "users" && isUsersCreateRoute ? canManage : allowed(activeTab));

  useRequireAccess(routeAllowed, { loading, fallback: "/settings/connections" });

  const connectionId = active === "connections" && segments[1] && isOpaqueId(segments[1]) ? segments[1] : undefined;
  const { data: activeConnection } = useConnection(connectionId, { enabled: Boolean(connectionId) });
  const idLabels = activeConnection ? { 1: activeConnection.label } : undefined;

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-4" items={breadcrumbItems(segments, idLabels)} />
      <Tabs value={active} className="max-w-full">
        <div className="max-w-full overflow-x-auto overflow-y-hidden scrollbar-thin">
          <TabsList className="w-max min-w-max">
            {TABS.filter(featureEnabled).map((t) =>
              allowed(t) ? (
                <TabsTrigger
                  key={t.value}
                  value={t.value}
                  nativeButton={false}
                  className="flex-none"
                  render={<Link href={`/settings/${t.value}`} />}
                >
                  <t.icon className="size-3.5" /> {t.label}
                </TabsTrigger>
              ) : (
                <TabsTrigger key={t.value} value={t.value} disabled className="flex-none">
                  <t.icon className="size-3.5" /> {t.label}
                </TabsTrigger>
              ),
            )}
          </TabsList>
        </div>
      </Tabs>
      <div className="w-full mt-6">{children}</div>
    </div>
  );
}
