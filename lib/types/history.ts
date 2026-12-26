export type HistoryAction = "create" | "update" | "delete";

export interface HistoryRow {
  id: string;
  connectionId: string;
  schema: string | null;
  table: string;
  pk: Record<string, unknown>;
  revision: number;
  action: HistoryAction;
  data: Record<string, unknown> | null;
  actor: string | null;
  createdAt: string;
}
