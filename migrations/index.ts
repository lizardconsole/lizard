import type { Migration } from "./runner";
import { migration as m0001 } from "./0001_init";
import { migration as m0002 } from "./0002_column_overrides_redacted";
import { migration as m0003 } from "./0003_connections_engine";
import { migration as m0004 } from "./0004_user_table_prefs";
import { migration as m0005 } from "./0005_pk_and_enum_overrides";
import { migration as m0006 } from "./0006_searchable_tables";
import { migration as m0007 } from "./0007_grid_settings";
import { migration as m0008 } from "./0008_connection_options";
import { migration as m0009 } from "./0009_connection_disabled";
import { migration as m0010 } from "./0010_dashboard_pins";
import { migration as m0011 } from "./0011_dashboard_variables";
import { migration as m0012 } from "./0012_card_fields";
import { migration as m0014 } from "./0014_audit_retention";
import { migration as m0015 } from "./0015_audit_filter_indexes";
import { migration as m0017 } from "./0017_connection_read_only";
import { migration as m0018 } from "./0018_dashboard_ownership";
import { migration as m0019 } from "./0019_dashboard_options";
import { migration as m0020 } from "./0020_column_overrides_extra";
import { migration as m0021 } from "./0021_teams";
import { migration as m0022 } from "./0022_dashboard_versions";
import { migration as m0023 } from "./0023_export_jobs";
import { migration as m0024 } from "./0024_user_prefs";
import { migration as m0025 } from "./0025_user_conn_prefs";
import { migration as m0026 } from "./0026_connection_description";
import { migration as m0027 } from "./0027_tags";
import { migration as m0028 } from "./0028_table_tags";
import { migration as m0029 } from "./0029_connection_label";
import { migration as m0030 } from "./0030_table_override_note";

export type { Migration } from "./runner";
export { runMigrations } from "./runner";

// Applied in order; add new migrations by appending, never reordering or
// editing an already-shipped one.
export const MIGRATIONS: Migration[] = [
  m0001,
  m0002,
  m0003,
  m0004,
  m0005,
  m0006,
  m0007,
  m0008,
  m0009,
  m0010,
  m0011,
  m0012,
  m0014,
  m0015,
  m0017,
  m0018,
  m0019,
  m0020,
  m0021,
  m0022,
  m0023,
  m0024,
  m0025,
  m0026,
  m0027,
  m0028,
  m0029,
  m0030,
];
