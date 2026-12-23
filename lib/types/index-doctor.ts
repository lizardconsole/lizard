import type { DbEngine } from "./connection";

export type IndexImpact = "high" | "medium" | "low";

export interface IndexDoctorPanelRef {
  id: string;
  title: string;
}

export interface IndexSuggestion {
  schema: string | null;
  table: string;
  columns: string[];
  name: string;
  sql: string;
  impact: IndexImpact;
  reason: string;
  panels: IndexDoctorPanelRef[];
}

export interface CoveredIndexSuggestion {
  schema: string | null;
  table: string;
  columns: string[];
  existingIndex: string;
}

export interface IndexDoctorConnection {
  name: string;
  label: string;
  engine: DbEngine;
  panels: IndexDoctorPanelRef[];
  unsupportedReason: string | null;
  canApply: boolean;
}

export type IndexDoctorEvent =
  | { type: "plan"; connections: IndexDoctorConnection[] }
  | { type: "progress"; connection: string; done: number; total: number }
  | {
      type: "suggestions";
      connection: string;
      suggestions: IndexSuggestion[];
      covered: CoveredIndexSuggestion[];
      failedBatches: number;
      totalBatches: number;
    }
  | { type: "connection_error"; connection: string; message: string }
  | { type: "error"; message: string }
  | { type: "done" };

export interface IndexToApply {
  schema: string | null;
  table: string;
  columns: string[];
}

export type IndexApplyEvent =
  | { type: "applying"; name: string }
  | { type: "applied"; name: string; duration: number }
  | { type: "skipped"; name: string; reason: string }
  | { type: "failed"; name: string; message: string }
  | { type: "error"; message: string }
  | { type: "done" };
