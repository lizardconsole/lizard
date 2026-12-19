"use client";

import type { ReactNode } from "react";
import type { ClientConfig } from "./read-client";

export const config: ClientConfig = {
  features: { ai: false, export: false, import: false, backup: false, storage: false },
  auth: { mode: "password", providerName: "" },
  DEFAULT_PAGE_SIZE: 0,
  PAGE_MAX_SIZE: 0,
  QUERY_BATCH_MAX_SIZE: 0,
  SQL_COMPLETION_MAX_CONNECTIONS: 0,
  CONNECTION_PICKER_SELECT_THRESHOLD: 0,
  SCHEMA_PICKER_SELECT_THRESHOLD: 0,
  DASHBOARD_MAX_PINNED: 0,
  DEFAULT_PANEL_CACHE_SECONDS: 0,
  PANEL_REFRESH_MAX_JITTER: 0,
  DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS: 0,
  VARIABLE_OPTIONS_MAX_ROWS: 0,
  TIMEZONE_COOKIE: "",
  TIMEZONE_COOKIE_MAX_AGE_SECONDS: 0,
  LLM_MAX_EXPLORATION_STEPS: 0,
  LLM_MAX_SCOPE_CONNECTIONS: 0,
  LLM_DEFAULT_TEMPERATURE: 0,
  LLM_DASHBOARD_MAX_EXPLORATION_STEPS: 0,
  LLM_DASHBOARD_PANEL_CONCURRENCY: 0,
  LLM_DASHBOARD_PANEL_STEPS_CEILING: 0,
  LLM_MAX_EXPLORATION_STEPS_CEILING: 0,
  LLM_PANEL_FIX_MAX_STEPS_CEILING: 0,
  AUDIT_READ_RETENTION_DAYS: 0,
  AUDIT_WRITE_RETENTION_DAYS: 0,
  AUDIT_MAX_ROWS: 0,
  IMPORT_JSON_MAX_BYTES: 0,
  SCHEMA_META_STALE_TIME: 0,
};

export function ClientConfigProvider({ value, children }: { value: ClientConfig; children: ReactNode }) {
  Object.assign(config, value);
  return children;
}
