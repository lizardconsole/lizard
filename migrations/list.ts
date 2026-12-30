import type { Migration } from "kysely/migration";
import * as users from "./1790622179397_users";
import * as sessions from "./1790622179398_sessions";
import * as connections from "./1790622179399_connections";
import * as virtual_fks from "./1790622179400_virtual_fks";
import * as table_overrides from "./1790622179401_table_overrides";
import * as column_overrides from "./1790622179402_column_overrides";
import * as user_column_prefs from "./1790622179403_user_column_prefs";
import * as user_table_prefs from "./1790622179404_user_table_prefs";
import * as user_prefs from "./1790622179405_user_prefs";
import * as user_conn_prefs from "./1790622179406_user_conn_prefs";
import * as record_comments from "./1790622179407_record_comments";
import * as saved_views from "./1790622179408_saved_views";
import * as dashboards from "./1790622179409_dashboards";
import * as panels from "./1790622179410_panels";
import * as dashboard_versions from "./1790622179411_dashboard_versions";
import * as dashboard_pins from "./1790622179412_dashboard_pins";
import * as teams from "./1790622179413_teams";
import * as team_members from "./1790622179414_team_members";
import * as team_connections from "./1790622179415_team_connections";
import * as dashboard_teams from "./1790622179416_dashboard_teams";
import * as tags from "./1790622179417_tags";
import * as connection_tags from "./1790622179418_connection_tags";
import * as dashboard_tags from "./1790622179419_dashboard_tags";
import * as team_tags from "./1790622179420_team_tags";
import * as audit_log from "./1790622179421_audit_log";
import * as histories from "./1790622179422_histories";
import * as explore_views from "./1790622179423_explore_views";
import * as team_labels from "./1790622179424_team_labels";
import * as admin_team from "./1790622179425_admin_team";
import * as user_identities from "./1790622179426_user_identities";
import * as storages from "./1790622179427_storages";
import * as panel_columns from "./1790622179428_panel_columns";
import * as explore_view_connections from "./1790622179429_explore_view_connections";
import * as audit_connections_index from "./1790622179430_audit_connections_index";
import * as apps from "./1790622179431_apps";
import * as app_limits from "./1790622179432_app_limits";

export const MIGRATIONS: Record<string, Migration> = {
  "1790622179397_users": users,
  "1790622179398_sessions": sessions,
  "1790622179399_connections": connections,
  "1790622179400_virtual_fks": virtual_fks,
  "1790622179401_table_overrides": table_overrides,
  "1790622179402_column_overrides": column_overrides,
  "1790622179403_user_column_prefs": user_column_prefs,
  "1790622179404_user_table_prefs": user_table_prefs,
  "1790622179405_user_prefs": user_prefs,
  "1790622179406_user_conn_prefs": user_conn_prefs,
  "1790622179407_record_comments": record_comments,
  "1790622179408_saved_views": saved_views,
  "1790622179409_dashboards": dashboards,
  "1790622179410_panels": panels,
  "1790622179411_dashboard_versions": dashboard_versions,
  "1790622179412_dashboard_pins": dashboard_pins,
  "1790622179413_teams": teams,
  "1790622179414_team_members": team_members,
  "1790622179415_team_connections": team_connections,
  "1790622179416_dashboard_teams": dashboard_teams,
  "1790622179417_tags": tags,
  "1790622179418_connection_tags": connection_tags,
  "1790622179419_dashboard_tags": dashboard_tags,
  "1790622179420_team_tags": team_tags,
  "1790622179421_audit_log": audit_log,
  "1790622179422_histories": histories,
  "1790622179423_explore_views": explore_views,
  "1790622179424_team_labels": team_labels,
  "1790622179425_admin_team": admin_team,
  "1790622179426_user_identities": user_identities,
  "1790622179427_storages": storages,
  "1790622179428_panel_columns": panel_columns,
  "1790622179429_explore_view_connections": explore_view_connections,
  "1790622179430_audit_connections_index": audit_connections_index,
  "1790622179431_apps": apps,
  "1790622179432_app_limits": app_limits,
};
