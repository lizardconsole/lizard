"use client";

import type { ReactNode } from "react";
import type { ClientConfig } from "./read-client";

export const config: ClientConfig = {
  features: { ai: false, export: false, import: false },
  DEFAULT_PAGE_SIZE: 0,
  MAX_CONNECTION_PAGE: 0,
  DEFAULT_CONNECTION_PAGE: 0,
  CONNECTION_PICKER_SELECT_THRESHOLD: 0,
  SCHEMA_PICKER_SELECT_THRESHOLD: 0,
  MAX_PINNED_DASHBOARDS: 0,
  DEFAULT_PANEL_CACHE_SECONDS: 0,
  PANEL_REFRESH_MAX_JITTER_MS: 0,
  DEFAULT_VARIABLE_OPTIONS_CACHE_SECONDS: 0,
  TIMEZONE_COOKIE: "",
  TIMEZONE_COOKIE_MAX_AGE_S: 0,
  AI_MAX_EXPLORATION_STEPS: 0,
  AI_MAX_SCOPE_CONNECTIONS: 0,
  AI_TEMPERATURE_DEFAULT: 0,
  AI_DASHBOARD_MAX_EXPLORATION_STEPS: 0,
  AI_DASHBOARD_MAX_EXPLORATION_STEPS_CEILING: 0,
  AI_QUERY_MAX_EXPLORATION_STEPS_CEILING: 0,
};

export function ClientConfigProvider({ value, children }: { value: ClientConfig; children: ReactNode }) {
  Object.assign(config, value);
  return children;
}
