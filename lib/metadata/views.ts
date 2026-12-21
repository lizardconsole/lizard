import { format } from "date-fns";
import { TZDate } from "@date-fns/tz";
import type { BlockSpec, ExploreView } from "@/lib/types";
import { v7 } from "@/lib/uuid";
import { type Row, db, jsonArrayHasAny, statement, transaction } from "@/lib/metadata";
import { EXPLORE_VIEW_TAGS, setTags, tagNames, tagsColumn } from "./tags";
import { assertKnownConnections } from "./dashboard";

export interface ExploreViewInput {
  ownerId: string;
  shared: boolean;
  name: string;
  connections: string[];
  tags: string[];
  spec: BlockSpec;
}

export interface ExploreViewPatch {
  shared?: boolean | undefined;
  name?: string | undefined;
  connections?: string[] | undefined;
  tags?: string[] | undefined;
  spec?: BlockSpec | undefined;
}

const SELECT_VIEW = `SELECT v.*, ${tagsColumn(EXPLORE_VIEW_TAGS, "v")},
    EXISTS (SELECT 1 FROM explore_view_pins p WHERE p.view_id = v.id AND p.user_id = ?) AS pinned
  FROM explore_views v`;

function timestamp(): string {
  return format(new TZDate(Date.now(), "UTC"), "yyyy-MM-dd HH:mm:ss");
}

function rowToExploreView(r: Row): ExploreView {
  return {
    id: r.id as string,
    ownerId: r.owner_id as string,
    shared: !!r.shared,
    name: r.name as string,
    connections: JSON.parse(r.connections as string) as string[],
    tags: JSON.parse((r.tags as string) || "[]"),
    spec: JSON.parse(r.spec as string),
    pinned: !!r.pinned,
    createdAt: r.created_at as string,
    updatedAt: r.updated_at as string,
  };
}

export async function listExploreViews(userId: string, connectionId?: string): Promise<ExploreView[]> {
  const rows = await db()
    .selectFrom("explore_views as v")
    .selectAll("v")
    .select(tagNames(EXPLORE_VIEW_TAGS, "v").as("tags"))
    .select((eb) =>
      eb
        .exists(
          eb.selectFrom("explore_view_pins as p").select("p.view_id").whereRef("p.view_id", "=", "v.id").where("p.user_id", "=", userId),
        )
        .as("pinned"),
    )
    .where((eb) => eb.or([eb("v.shared", "=", 1), eb("v.owner_id", "=", userId)]))
    .$if(!!connectionId, (qb) => qb.where(jsonArrayHasAny("v.connections", [connectionId!])))
    .orderBy("v.updated_at", "desc")
    .orderBy("v.id", "desc")
    .execute();
  return rows.map(rowToExploreView);
}

export async function getExploreView(id: string, userId: string): Promise<ExploreView | null> {
  const row = await statement(`${SELECT_VIEW} WHERE v.id = ?`).get(userId, id);
  return row ? rowToExploreView(row) : null;
}

export async function addExploreView(input: ExploreViewInput): Promise<ExploreView> {
  const id = v7();
  const at = timestamp();
  await assertKnownConnections(input.connections);
  await transaction(async () => {
    await statement(
      "INSERT INTO explore_views (id, owner_id, shared, name, connections, spec, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    ).run(id, input.ownerId, input.shared ? 1 : 0, input.name, JSON.stringify(input.connections), JSON.stringify(input.spec), at, at);
    await setTags(EXPLORE_VIEW_TAGS, id, input.tags);
  });
  return (await getExploreView(id, input.ownerId))!;
}

export async function updateExploreView(existing: ExploreView, patch: ExploreViewPatch, userId: string): Promise<ExploreView | null> {
  const connections = patch.connections ?? existing.connections;
  await assertKnownConnections(connections);
  await transaction(async () => {
    await statement("UPDATE explore_views SET shared = ?, name = ?, connections = ?, spec = ?, updated_at = ? WHERE id = ?").run(
      (patch.shared ?? existing.shared) ? 1 : 0,
      patch.name ?? existing.name,
      JSON.stringify(connections),
      JSON.stringify(patch.spec ?? existing.spec),
      timestamp(),
      existing.id,
    );
    if (patch.tags !== undefined) await setTags(EXPLORE_VIEW_TAGS, existing.id, patch.tags);
  });
  return getExploreView(existing.id, userId);
}

export async function deleteExploreView(id: string): Promise<void> {
  await transaction(async () => {
    await statement("DELETE FROM explore_view_pins WHERE view_id = ?").run(id);
    await statement("DELETE FROM explore_view_tags WHERE view_id = ?").run(id);
    await statement("DELETE FROM explore_views WHERE id = ?").run(id);
  });
}

export async function setExploreViewPinned(userId: string, viewId: string, pinned: boolean): Promise<void> {
  if (pinned) {
    await statement("INSERT INTO explore_view_pins (user_id, view_id) VALUES (?, ?) ON CONFLICT DO NOTHING").run(userId, viewId);
  } else {
    await statement("DELETE FROM explore_view_pins WHERE user_id = ? AND view_id = ?").run(userId, viewId);
  }
}
