"use client";

import { usePermission, type Permission } from "@/hooks/permission";
import type { FeatureFlags } from "@/lib/flags";
import type { BreadcrumbItem } from "@/components/breadcrumbs";
import type { ChildrenProps } from "@/lib/types";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { Database, DatabaseBackup, Eraser, HardDrive, ScrollText, User, Users, type LucideIcon } from "lucide-react";
import { config } from "@/config/client";
import { useConnection } from "./use-connection";

interface SettingsTab {
  value: string;
  label: string;
  icon: LucideIcon;
  requires?: keyof Permission;
  feature?: keyof FeatureFlags;
}

const TABS: SettingsTab[] = [
  { value: "connections", label: "Connections", icon: Database },
  { value: "storage", label: "Storage", icon: HardDrive, requires: "isAdmin" },
  { value: "users", label: "Users", icon: User, requires: "canManage" },
  { value: "teams", label: "Teams", icon: Users },
  { value: "audit", label: "Audit log", icon: ScrollText, requires: "canManage" },
  { value: "cleanup", label: "Cleanup", icon: Eraser, requires: "isAdmin" },
  { value: "backup", label: "Backup", icon: DatabaseBackup, requires: "isAdmin", feature: "backup" },
];

const SEGMENT_LABELS: Record<string, string> = {
  connections: "Connections",
  users: "Users",
  teams: "Teams",
  storage: "Storage",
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
  const { loading } = useAuth();
  const permission = usePermission();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean).slice(1);
  const active = segments[0] ?? "connections";
  const activeTab = TABS.find((t) => t.value === active);
  function featureEnabled(t: SettingsTab): boolean {
    return !t.feature || config.features[t.feature];
  }
  function allowed(t: SettingsTab): boolean {
    return featureEnabled(t) && (!t.requires || permission[t.requires]);
  }
  const isUsersCreateRoute = active === "users" && segments[1] === "create";
  const routeAllowed = !activeTab || (isUsersCreateRoute ? permission.canManage : allowed(activeTab));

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
