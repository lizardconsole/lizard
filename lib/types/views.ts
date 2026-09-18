import type { SavedViewConfig } from "@/lib/schemas/saved-view";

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
