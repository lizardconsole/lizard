import type { PanelView } from "./dashboard";

export type LiveRowAction = "create" | "update" | "delete" | "bulk";

export interface LiveRowEvent {
  type: "row";
  action: LiveRowAction;
  pk: Record<string, unknown> | null;
  actor?: string;
}

export type LiveCommentAction = "create" | "delete";

export interface LiveCommentEvent {
  type: "comment";
  action: LiveCommentAction;
  commentId: string;
}

export interface LiveDashboardEvent {
  type: "dashboard";
}

export interface LivePanel {
  view: PanelView;
  connections: string[];
}

export interface LivePanelEvent {
  type: "panel";
  panels: LivePanel[];
}

export type DashboardEvent = LiveDashboardEvent | LivePanelEvent;

export type TableEvent = LiveRowEvent | LiveCommentEvent;

export interface LivePanelMessage {
  type: "panel";
  panels: PanelView[];
  lockedPanelIds: string[];
}

export type DashboardLiveMessage = LiveDashboardEvent | LivePanelMessage;
