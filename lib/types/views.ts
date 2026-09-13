export interface RecordComment {
  id: string;
  authorId: string;
  authorName: string | null;
  connectionId: string;
  schema: string;
  table: string;
  pkKey: string;
  body: string;
  createdAt: string;
}

export interface SavedView {
  id: string;
  ownerId: string;
  shared: boolean;
  connectionId: string;
  schema: string;
  table: string;
  name: string;
  config: SavedViewConfig;
  createdAt: string;
}

export interface SavedViewConfig {
  filterSet?: unknown;
  sort?: string;
  sortDir?: "asc" | "desc";
  search?: string;
  columnVisibility?: Record<string, boolean>;
  viewType?: "table" | "kanban" | "gallery" | "calendar" | "tree";
  groupBy?: string | null;
  refreshMs?: number;

  builtIn?: boolean;
  hidden?: boolean;
  maxInlineViews?: number;
}
