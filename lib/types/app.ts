export const APP_ROLES = ["reader", "editor"] as const;

export type AppRole = (typeof APP_ROLES)[number];

export const APP_KEY_EXPIRY_DAYS = [7, 30, 90, 180, 365] as const;

export type AppKeyExpiryDays = (typeof APP_KEY_EXPIRY_DAYS)[number];

export const DEFAULT_APP_KEY_EXPIRY_DAYS: AppKeyExpiryDays = 90;

export const APP_MAX_CONNECTIONS = 200;

export interface AppOwner {
  id: string;
  name: string;
}

export interface AppSummary {
  id: string;
  name: string;
  role: AppRole;
  owner: AppOwner;
  connectionCount: number;
  keyCount: number;
  createdAt: string;
}

export interface AppKeySummary {
  id: string;
  name: string;
  hint: string;
  expiresAt: string;
  lastUsedAt: string | null;
  createdAt: string;
}

export interface AppDetail {
  id: string;
  name: string;
  role: AppRole;
  effectiveRole: AppRole;
  owner: AppOwner;
  connections: string[];
  createdAt: string;
  keys: AppKeySummary[];
}

export interface CreatedAppKey {
  key: AppKeySummary;
  secret: string;
}
