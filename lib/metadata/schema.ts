import type { Generated } from "kysely";
import type { Access, TeamRole } from "@/lib/auth/store";
import type { DBEngine, StorageProvider } from "@/lib/types";
import type { AppRole } from "@/lib/types/app";

export interface TeamsTable {
  id: string;
  name: string;
  label: Generated<string>;
  created_at: Generated<string>;
}

export interface TeamMembersTable {
  team_id: string;
  user_id: string;
  role: Generated<TeamRole>;
}

export interface TeamConnectionsTable {
  team_id: string;
  connection_id: string;
  access: Generated<Access>;
}

export interface UsersTable {
  id: string;
  email: string;
  name: string | null;
  password_hash: string;
  disabled: Generated<number>;
  created_at: Generated<string>;
  last_sign_in_at: string | null;
}

export interface AuditLogTable {
  id: Generated<number>;
  actor: Generated<string>;
  app_id: string | null;
  action: string;
  sql: string | null;
  connections: string | null;
  row_count: number | null;
  duration_ms: number | null;
  error: string | null;
  created_at: Generated<string>;
}

export interface TagsTable {
  id: Generated<number>;
  name: string;
}

export interface ConnectionTagsTable {
  connection_id: string;
  tag_id: number;
}

export interface DashboardTagsTable {
  dashboard_id: string;
  tag_id: number;
}

export interface TeamTagsTable {
  team_id: string;
  tag_id: number;
}

export interface ExploreViewTagsTable {
  view_id: string;
  tag_id: number;
}

export interface ConnectionsTable {
  id: string;
  name: string;
  label: string | null;
  engine: Generated<DBEngine>;
  host: string;
  port: number;
  database: string;
  read_user: string;
  read_password: string;
  write_user: string | null;
  write_password: string | null;
  ssl: Generated<number>;
  allowed_schemas: string | null;
  options: string | null;
  disabled: Generated<number>;
  read_only: Generated<number>;
  description: string | null;
  created_at: Generated<string>;
}

export interface StoragesTable {
  id: string;
  name: string;
  label: string | null;
  provider: StorageProvider;
  location: string;
  options: string | null;
  secret: string | null;
  created_at: Generated<string>;
}

export interface DashboardsTable {
  id: string;
  name: string;
  refresh_seconds: number | null;
  owner_id: Generated<string>;
  shared: Generated<number>;
  variables: Generated<string>;
  options: string | null;
  created_at: Generated<string>;
}

export interface PanelsTable {
  id: string;
  dashboard_id: string;
  title: Generated<string>;
  connections: Generated<string>;
  chart_spec: string;
  x: Generated<number>;
  y: Generated<number>;
  w: Generated<number>;
  h: Generated<number>;
}

export interface DashboardTeamsTable {
  dashboard_id: string;
  team_id: string;
}

export interface DashboardPinsTable {
  user_id: string;
  dashboard_id: string;
  created_at: Generated<string>;
}

export interface DashboardVersionsTable {
  id: Generated<number>;
  dashboard_id: string;
  created_at: Generated<string>;
  created_by: string | null;
  snapshot: string;
}

export interface UserIdentitiesTable {
  issuer: string;
  subject: string;
  user_id: string;
  created_at: Generated<string>;
}

export interface ExploreViewsTable {
  id: string;
  owner_id: string;
  shared: Generated<number>;
  name: string;
  connections: Generated<string>;
  spec: string;
  created_at: Generated<string>;
  updated_at: Generated<string>;
}

export interface ExploreViewPinsTable {
  user_id: string;
  view_id: string;
  created_at: Generated<string>;
}

export interface AppsTable {
  id: string;
  name: string;
  user_id: string;
  role: Generated<AppRole>;
  created_at: Generated<string>;
}

export interface AppConnectionsTable {
  app_id: string;
  connection_id: string;
}

export interface AppKeysTable {
  id: string;
  app_id: string;
  name: string;
  key_hash: string;
  key_hint: string;
  expires_at: string;
  last_used_at: string | null;
  created_at: Generated<string>;
}

export interface Database {
  apps: AppsTable;
  app_connections: AppConnectionsTable;
  app_keys: AppKeysTable;
  user_identities: UserIdentitiesTable;
  connections: ConnectionsTable;
  storages: StoragesTable;
  dashboards: DashboardsTable;
  panels: PanelsTable;
  dashboard_teams: DashboardTeamsTable;
  dashboard_pins: DashboardPinsTable;
  dashboard_versions: DashboardVersionsTable;
  tags: TagsTable;
  connection_tags: ConnectionTagsTable;
  dashboard_tags: DashboardTagsTable;
  team_tags: TeamTagsTable;
  explore_views: ExploreViewsTable;
  explore_view_pins: ExploreViewPinsTable;
  explore_view_tags: ExploreViewTagsTable;
  users: UsersTable;
  teams: TeamsTable;
  team_members: TeamMembersTable;
  team_connections: TeamConnectionsTable;
  audit_log: AuditLogTable;
}
