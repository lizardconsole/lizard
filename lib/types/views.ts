import type { SavedViewConfig } from "@/lib/schemas/saved-view";
import type { BlockSpec } from "./dashboard";

export interface ExploreView {
  id: string;
  ownerId: string;
  shared: boolean;
  name: string;
  connections: string[];
  tags: string[];
  spec: BlockSpec;
  pinned: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface RecordComment {
  id: string;
  authorId: string;
  authorName: string | null;
  connectionId: string;
  schema: string | null;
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
  schema: string | null;
  table: string;
  name: string;
  config: SavedViewConfig;
  createdAt: string;
}
