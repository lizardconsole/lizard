import type { Dashboard, DashboardOptions, DashboardVariable } from "@/lib/types";

export interface DashboardPatch {
  name?: string;
  refreshSeconds?: number | null;
  variables?: DashboardVariable[];
  shared?: boolean;
  teams?: string[];
  tags?: string[];
  ownerId?: string;
  options?: Partial<DashboardOptions>;
}

export interface SettingsTabProps {
  dash: Dashboard;
  patch(fields: DashboardPatch): Promise<void>;
}
