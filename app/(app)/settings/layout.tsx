"use client";

import { usePermission, type Permission } from "@/hooks/permission";
import type { FeatureFlags } from "@/lib/flags";
import type { ChildrenProps } from "@/lib/types";
import { usePathname } from "next/navigation";
import { useAuth } from "@/components/auth-context";
import { useRequireAccess } from "@/hooks/require-access";
import { Breadcrumbs, type BreadcrumbItem, type BreadcrumbMenuItem } from "@/components/breadcrumbs";
import { Database, DatabaseBackup, Eraser, HardDrive, KeyRound, ScrollText, User, Users, type LucideIcon } from "lucide-react";
import { config } from "@/config/client";
import { useApp } from "./apps/hooks";
import { useConnection } from "./hooks";
import { useStorage } from "./storage/hooks";
import { useTeam } from "./teams-combobox";
import { useUser } from "./user-combobox";

interface SettingsSection {
  value: string;
  label: string;
  icon: LucideIcon;
  requires?: keyof Permission;
  feature?: keyof FeatureFlags;
}

const SECTIONS: SettingsSection[] = [
  { value: "connections", label: "Connections", icon: Database },
  { value: "storage", label: "Storage", icon: HardDrive, requires: "isAdmin" },
  { value: "users", label: "Users", icon: User, requires: "canManage" },
  { value: "teams", label: "Teams", icon: Users },
  { value: "apps", label: "Apps", icon: KeyRound },
  { value: "audit", label: "Audit log", icon: ScrollText, requires: "canManage" },
  { value: "cleanup", label: "Cleanup", icon: Eraser, requires: "isAdmin" },
  { value: "backup", label: "Backup", icon: DatabaseBackup, requires: "isAdmin", feature: "backup" },
];

const SEGMENT_LABELS: Record<string, string> = {
  connections: "Connections",
  users: "Users",
  teams: "Teams",
  apps: "Apps",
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

function breadcrumbItems(segments: string[], menu: BreadcrumbMenuItem[], idLabels: Record<number, string> = {}): BreadcrumbItem[] {
  const items: BreadcrumbItem[] = [
    { label: "Home", link: "/" },
    { label: "Settings", link: "/settings" },
  ];
  let path = "";
  segments.forEach((segment, i) => {
    path += `/${segment}`;
    if (isOpaqueId(segment)) {
      if (!idLabels[i]) return;
      items.push({ label: idLabels[i], link: `/settings${path}` });
      return;
    }
    const item: BreadcrumbItem = { label: SEGMENT_LABELS[segment] ?? humanize(segment), link: `/settings${path}` };
    if (i === 0) item.menu = menu;
    items.push(item);
  });
  return items;
}

export default function SettingsLayout({ children }: ChildrenProps) {
  const { loading } = useAuth();
  const permission = usePermission();
  const pathname = usePathname();
  const segments = pathname.split("/").filter(Boolean).slice(1);
  const active = segments[0];
  const activeSection = SECTIONS.find((s) => s.value === active);
  function allowed(s: SettingsSection): boolean {
    if (s.feature && !config.features[s.feature]) return false;
    return !s.requires || permission[s.requires];
  }

  useRequireAccess(!activeSection || allowed(activeSection), { loading, fallback: "/settings" });

  const openId = segments[1] && isOpaqueId(segments[1]) ? segments[1] : undefined;
  const { data: activeConnection } = useConnection(active === "connections" ? openId : undefined);
  const { data: activeApp } = useApp(active === "apps" ? openId : undefined);
  const { team: activeTeam } = useTeam(active === "teams" ? openId : undefined);
  const { data: activeStorage } = useStorage(active === "storage" ? openId : undefined);
  const { user: activeUser } = useUser(active === "users" ? openId : undefined);
  const openLabel =
    activeConnection?.label ?? activeApp?.name ?? activeTeam?.label ?? activeStorage?.name ?? (activeUser?.name || activeUser?.email);
  const idLabels = openLabel ? { 1: openLabel } : undefined;
  const menu = SECTIONS.filter(allowed).map((s) => ({ label: s.label, link: `/settings/${s.value}`, icon: s.icon }));

  return (
    <div className="container mx-auto">
      <Breadcrumbs className="mb-6" items={breadcrumbItems(segments, menu, idLabels)} />
      {children}
    </div>
  );
}
