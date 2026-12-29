import { sql, type Expression, type ExpressionBuilder, type SqlBool } from "kysely";
import type { PagedRows } from "@/lib/types/route";
import type { DBEngine } from "@/lib/types";
import { supportsSchemas } from "@/lib/connection-files";
import type { User } from "@/lib/auth/store";
import { permission } from "@/lib/auth/permission";
import { LIKE, db, likeEscape } from "@/lib/metadata";
import type { Database as MetadataSchema } from "./schema";
import { CONNECTION_TAGS, hasTag, tagNames } from "./tags";

export interface ConnectionOption {
  id: string;
  name: string;
  label: string;
  engine: DBEngine;
  database: string;
  tags: string[];
  canWrite: boolean;
  hasSchemas: boolean;
}

export interface ConnectionPickerRow {
  id: string;
  name: string;
  label: string;
  engine: DBEngine;
  database: string;
  tags: string[];
  readOnly: boolean;
  hasSchemas: boolean;
}

export interface ListedConnection extends ConnectionPickerRow {
  actorCanWrite: boolean;
}

export interface ConnectionOptionQuery {
  user: User;
  q: string | undefined;
  tags: string[];
  limit: number;
  engine?: DBEngine | undefined;
  teamId?: string | undefined;
  namePrefix?: string | undefined;
}

interface PickerSelection {
  id: string;
  name: string;
  label: string | null;
  engine: DBEngine;
  database: string;
  host: string;
  options: string | null;
  read_only: number;
  tags: string | null;
}

const PICKER_COLUMNS = [
  "connections.id",
  "connections.name",
  "connections.label",
  "connections.engine",
  "connections.database",
  "connections.host",
  "connections.options",
  "connections.read_only",
] as const;

function toPickerRow(r: PickerSelection): ConnectionPickerRow {
  return {
    id: r.id,
    name: r.name,
    label: r.label || r.name,
    engine: r.engine,
    database: r.database,
    tags: r.tags ? (JSON.parse(r.tags) as string[]) : [],
    readOnly: !!r.read_only,
    hasSchemas: supportsSchemas(r),
  };
}

export function toConnectionOption(row: ConnectionPickerRow, actorCanWrite: boolean): ConnectionOption {
  return {
    id: row.id,
    name: row.name,
    label: row.label,
    engine: row.engine,
    database: row.database,
    tags: row.tags,
    canWrite: !row.readOnly && actorCanWrite,
    hasSchemas: row.hasSchemas,
  };
}

export function grantedToTeamSql(teamId: string, user: User) {
  const member = user.isAdmin ? sql`` : sql` AND tc.team_id IN (SELECT tm.team_id FROM team_members tm WHERE tm.user_id = ${user.id})`;
  return sql`SELECT tc.connection_id FROM team_connections tc WHERE tc.team_id = ${teamId}${member}`;
}

function connectionOptionConditions(
  eb: ExpressionBuilder<MetadataSchema, "connections">,
  opts: ConnectionOptionQuery,
): Expression<SqlBool>[] {
  const conditions: Expression<SqlBool>[] = [eb("connections.disabled", "=", 0)];
  const term = opts.q?.trim();
  if (term) {
    const pattern = `%${likeEscape(term)}%`;
    const like = sql.raw(LIKE);
    conditions.push(
      sql<SqlBool>`(connections.name ${like} ${pattern} ESCAPE '\\' OR connections.label ${like} ${pattern} ESCAPE '\\' OR connections.database ${like} ${pattern} ESCAPE '\\')`,
    );
  }
  const prefix = opts.namePrefix?.trim();
  if (prefix) {
    conditions.push(sql<SqlBool>`connections.name ${sql.raw(LIKE)} ${`${likeEscape(prefix)}%`} ESCAPE '\\'`);
  }
  if (opts.engine) conditions.push(eb("connections.engine", "=", opts.engine));
  if (opts.teamId) conditions.push(sql<SqlBool>`connections.id IN (${grantedToTeamSql(opts.teamId, opts.user)})`);
  for (const tag of opts.tags.filter(Boolean)) conditions.push(hasTag(CONNECTION_TAGS, "connections", tag));
  const { app, isAdmin, id } = opts.user;
  if (app) conditions.push(app.connections.length > 0 ? eb("connections.id", "in", app.connections) : sql<SqlBool>`1 = 0`);
  else if (!isAdmin) conditions.push(permission.granted(eb, id, "read"));
  return conditions;
}

export async function listConnectionOptions(opts: ConnectionOptionQuery): Promise<PagedRows<ListedConnection>> {
  const counted = await db()
    .selectFrom("connections")
    .select((eb) => eb.fn.countAll().as("n"))
    .where((eb) => eb.and(connectionOptionConditions(eb, opts)))
    .executeTakeFirst();
  const rows = await db()
    .selectFrom("connections")
    .select(PICKER_COLUMNS)
    .select(tagNames(CONNECTION_TAGS, "connections").as("tags"))
    .$if(!opts.user.isAdmin, (qb) => qb.select((eb) => permission.granted(eb, opts.user.id, "write").as("can_write")))
    .where((eb) => eb.and(connectionOptionConditions(eb, opts)))
    .orderBy("connections.created_at")
    .limit(opts.limit)
    .execute();
  return {
    rows: rows.map((r) => ({ ...toPickerRow(r), actorCanWrite: opts.user.isAdmin || (!opts.user.app && !!r.can_write) })),
    total: Number(counted?.n ?? 0),
  };
}

async function pickerRowWhere(column: "connections.id" | "connections.name", value: string): Promise<ConnectionPickerRow | null> {
  const row = await db()
    .selectFrom("connections")
    .select(PICKER_COLUMNS)
    .select(tagNames(CONNECTION_TAGS, "connections").as("tags"))
    .where(column, "=", value)
    .where("connections.disabled", "=", 0)
    .executeTakeFirst();
  return row ? toPickerRow(row) : null;
}

export async function getConnectionOption(idOrName: string): Promise<ConnectionPickerRow | null> {
  return (await pickerRowWhere("connections.id", idOrName)) ?? (await pickerRowWhere("connections.name", idOrName));
}
