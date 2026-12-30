"use client";

import type { ChildrenProps } from "@/lib/types";
import { Database, DatabaseBackup, Eraser, HardDrive, KeyRound, ScrollText, User, Users } from "lucide-react";
import { useAuth } from "@/components/auth-context";
import { usePermission } from "@/hooks/permission";
import { config } from "@/config/client";
import { SettingsCard } from "./settings-card";

interface SettingsGroupProps extends ChildrenProps {
  label: string;
}

function SettingsGroup({ label, children }: SettingsGroupProps) {
  return (
    <section>
      <h3 className="mb-2 text-[13px] font-medium text-muted-foreground">{label}</h3>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{children}</div>
    </section>
  );
}

export function SettingsHome() {
  const { loading } = useAuth();
  const { isAdmin, canManage } = usePermission();
  if (loading) return null;

  return (
    <div className="space-y-6">
      <h2 className="text-lg font-semibold">Settings</h2>
      <SettingsGroup label="Data">
        <SettingsCard
          href="/settings/connections"
          icon={Database}
          title="Connections"
          description="Databases and files Lizard can browse and query"
        />
        {isAdmin && (
          <SettingsCard
            href="/settings/storage"
            icon={HardDrive}
            title="Storage"
            description="Buckets and folders that hold your data files"
          />
        )}
      </SettingsGroup>
      <SettingsGroup label="Access">
        {canManage && (
          <SettingsCard href="/settings/users" icon={User} title="Users" description="People who can sign in and the teams they belong to" />
        )}
        <SettingsCard href="/settings/teams" icon={Users} title="Teams" description="Who can reach which connections and dashboards" />
        <SettingsCard href="/settings/apps" icon={KeyRound} title="Apps" description="Keys for scripts and AI tools, through the API or MCP" />
      </SettingsGroup>
      {canManage && (
        <SettingsGroup label="System">
          <SettingsCard href="/settings/audit" icon={ScrollText} title="Audit log" description="Every query and change, and who made it" />
          {isAdmin && (
            <SettingsCard
              href="/settings/cleanup"
              icon={Eraser}
              title="Cleanup"
              description="Reset labels, metadata and preferences to their defaults"
            />
          )}
          {isAdmin && config.features.backup && (
            <SettingsCard
              href="/settings/backup"
              icon={DatabaseBackup}
              title="Backup"
              description="Export or restore Lizard's own data"
            />
          )}
        </SettingsGroup>
      )}
    </div>
  );
}
