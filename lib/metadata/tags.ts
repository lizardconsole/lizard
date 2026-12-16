import { sql, type RawBuilder, type SqlBool } from "kysely";
import { memo } from "./cache";
import { DIALECT, LIKE, db, likeEscape, lockKeys } from "./db";
import { transaction } from "./transaction";

export const CONNECTION_TAGS = { table: "connection_tags", column: "connection_id" } as const;
export const DASHBOARD_TAGS = { table: "dashboard_tags", column: "dashboard_id" } as const;
export const TEAM_TAGS = { table: "team_tags", column: "team_id" } as const;
export const EXPLORE_VIEW_TAGS = { table: "explore_view_tags", column: "view_id" } as const;

export type TagJoin = typeof CONNECTION_TAGS | typeof DASHBOARD_TAGS | typeof TEAM_TAGS | typeof EXPLORE_VIEW_TAGS;

export const TAG_SUGGESTION_LIMIT = 20;

function tagNamesSql(join: TagJoin, alias: string): string {
  const ids = `SELECT tag_id FROM ${join.table} WHERE ${join.column} = ${alias}.id`;
  if (DIALECT === "postgres") {
    return `(SELECT COALESCE(json_agg(name ORDER BY name), '[]')::text FROM tags WHERE id IN (${ids}))`;
  }
  return `(SELECT json_group_array(name) FROM (
      SELECT name FROM tags
       WHERE id IN (${ids})
       ORDER BY name
    ))`;
}

function hasTagSql(join: TagJoin, alias: string): string {
  return `EXISTS (SELECT 1 FROM ${join.table}
            WHERE ${join.column} = ${alias}.id
              AND tag_id IN (SELECT id FROM tags WHERE lower(name) = lower(`;
}

export function tagsColumn(join: TagJoin, alias: string): string {
  return `${tagNamesSql(join, alias)} AS tags`;
}

export function tagFilterClause(join: TagJoin, alias: string): string {
  return `${hasTagSql(join, alias)}?)))`;
}

export function tagNames(join: TagJoin, alias: string): RawBuilder<string | null> {
  return sql<string | null>`${sql.raw(tagNamesSql(join, alias))}`;
}

export function hasTag(join: TagJoin, alias: string, tag: string): RawBuilder<SqlBool> {
  return sql<SqlBool>`${sql.raw(hasTagSql(join, alias))}${tag})))`;
}

async function tagIdFor(name: string): Promise<number | undefined> {
  await db()
    .insertInto("tags")
    .values({ name })
    .onConflict((oc) => oc.doNothing())
    .execute();
  const row = await db()
    .selectFrom("tags")
    .select("id")
    .where((eb) => eb(eb.fn("lower", ["name"]), "=", eb.fn("lower", [eb.val(name)])))
    .executeTakeFirst();
  return row?.id;
}

export async function setTags(join: TagJoin, entityId: string, names: string[]): Promise<void> {
  await transaction(async () => {
    await lockKeys(`${join.table}:${entityId}`);
    await db().deleteFrom(join.table).where(sql.ref(join.column), "=", entityId).execute();
    for (const raw of names) {
      const name = raw.trim();
      if (!name) continue;
      const id = await tagIdFor(name);
      if (id === undefined) continue;
      await db()
        .insertInto(join.table)
        .values({ [join.column]: entityId, tag_id: id })
        .onConflict((oc) => oc.doNothing())
        .execute();
    }
  });
}

export async function listTagsInUse(join: TagJoin): Promise<string[]> {
  const rows = await db()
    .selectFrom("tags")
    .select("name")
    .where("id", "in", db().selectFrom(join.table).select("tag_id"))
    .orderBy("name")
    .execute();
  return rows.map((r) => r.name);
}

export const tagNameById = memo<Promise<Map<number, string>>>(async () => {
  const rows = await db().selectFrom("tags").select(["id", "name"]).execute();
  return new Map(rows.map((r) => [r.id, r.name]));
});

export function tagNamesForIds(tagIds: number[] | null, byId: Map<number, string>): string[] {
  if (!tagIds) return [];
  return tagIds.map((id) => byId.get(id)).filter((name): name is string => !!name);
}

export async function resolveTagIds(names: string[]): Promise<number[]> {
  const ids: number[] = [];
  for (const raw of names) {
    const name = raw.trim();
    if (!name) continue;
    const id = await tagIdFor(name);
    if (id !== undefined) ids.push(id);
  }
  tagNameById.invalidate();
  return ids;
}

export async function searchTags(q = "", limit = TAG_SUGGESTION_LIMIT): Promise<string[]> {
  const term = q.trim();
  const rows = await db()
    .selectFrom("tags")
    .select("name")
    .$if(!!term, (qb) => qb.where(sql<SqlBool>`name ${sql.raw(LIKE)} ${`${likeEscape(term)}%`} ESCAPE '\\'`))
    .orderBy("name")
    .limit(limit)
    .execute();
  return rows.map((r) => r.name);
}

export async function pruneOrphanTags(): Promise<number> {
  const inUse = db()
    .selectFrom("connection_tags")
    .select("tag_id")
    .union(db().selectFrom("dashboard_tags").select("tag_id"))
    .union(db().selectFrom("team_tags").select("tag_id"))
    .union(db().selectFrom("explore_view_tags").select("tag_id"));
  const result = await db().deleteFrom("tags").where("id", "not in", inUse).executeTakeFirst();
  return Number(result.numDeletedRows);
}
