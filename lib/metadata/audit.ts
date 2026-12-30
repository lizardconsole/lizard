import { sql, type Expression, type ExpressionBuilder, type Insertable, type SqlBool } from "kysely";
import type { Actor } from "@/lib/auth/actor";
import {
  AUDIT_BATCH_SIZE,
  AUDIT_FLUSH_INTERVAL,
  AUDIT_MAX_ROWS,
  AUDIT_PRUNE_EVERY_N_WRITES,
  AUDIT_READ_RETENTION_DAYS,
  AUDIT_VACUUM_THRESHOLD,
  AUDIT_WRITE_RETENTION_DAYS,
} from "@/config";
import { createBatchWriter } from "@/lib/batch-writer";
import { once } from "@/lib/promise";
import { logger } from "@/lib/logger";
import { DIALECT, db, jsonArrayHasAny, jsonEach, transaction } from "@/lib/metadata";
import type { AuditLogTable, Database as MetadataSchema } from "./schema";

const SYSTEM_ACTOR = "system";

type AuditInsertRow = Insertable<AuditLogTable>;

const AUDIT_INSERT_CHUNK = 500;

const auditWriter = createBatchWriter<AuditInsertRow>("audit", {
  size: AUDIT_BATCH_SIZE,
  interval: AUDIT_FLUSH_INTERVAL,
  write(rows) {
    return transaction.escape(async () => {
      await transaction(async () => {
        for (let i = 0; i < rows.length; i += AUDIT_INSERT_CHUNK) {
          await db()
            .insertInto("audit_log")
            .values(rows.slice(i, i + AUDIT_INSERT_CHUNK))
            .execute();
        }
      });
      await maybePruneAudit(rows.length);
    });
  },
  onError: (err, rows) => logger.error({ err, rows: rows.length, component: "audit" }, "failed to write audit rows"),
});

export interface AuditEntry {
  actor?: Actor;
  action: string;
  sql?: string | null;
  connections?: string[] | null;
  rowCount?: number | null;
  duration?: number | null;
  error?: string | null;
}

export function logAudit(entry: AuditEntry): void {
  const app = typeof entry.actor === "object" ? entry.actor : null;
  const userId = typeof entry.actor === "object" ? entry.actor.id : entry.actor;
  auditWriter.add({
    actor: userId || SYSTEM_ACTOR,
    app_id: app?.appId ?? null,
    action: entry.action,
    sql: entry.sql ?? null,
    connections: entry.connections ? JSON.stringify(entry.connections) : null,
    row_count: entry.rowCount ?? null,
    duration_ms: entry.duration == null ? null : Math.round(entry.duration),
    error: entry.error ?? null,
  });
}

export interface BrowseEntry {
  actor: Actor | undefined;
  connectionId: string;
  sql: string;
  values?: unknown[];
  rowCount: number;
}

function stringifyValues(values: unknown[]): string {
  return JSON.stringify(values, (_key, value: unknown) => (typeof value === "bigint" ? String(value) : value));
}

export namespace logAudit {
  export function browse({ actor, connectionId, sql, values = [], rowCount }: BrowseEntry): void {
    if (!actor) return;
    logAudit({
      actor,
      action: "browse",
      sql: values.length > 0 ? `${sql} -- ${stringifyValues(values)}` : sql,
      connections: [connectionId],
      rowCount,
    });
  }

  export function flush(): Promise<void> {
    return auditWriter.flush();
  }
}

export interface AuditRow {
  id: number;
  actor: string;
  actor_email: string | null;
  app_id: string | null;
  app_name: string | null;
  action: string;
  sql: string | null;
  connections: string | null;
  connection_names: string | null;
  row_count: number | null;
  duration_ms: number | null;
  error: string | null;
  created_at: string;
}

export interface AuditFilters {
  actor?: string;
  action?: string;
  connection?: string;
  errorsOnly?: boolean;

  from?: string;
  to?: string;
  beforeId?: number;
  scope?: AuditScopeFilter;
}

interface AuditScopeFilter {
  connectionIds: string[];
}

const AUDIT_CONNECTIONS_EACH = sql.raw(jsonEach("audit_log.connections", "je"));

function auditConditions(eb: ExpressionBuilder<MetadataSchema, "audit_log">, filters: AuditFilters): Expression<SqlBool>[] {
  const conditions: Expression<SqlBool>[] = [];
  if (filters.actor) conditions.push(eb("audit_log.actor", "=", filters.actor));
  if (filters.action) conditions.push(eb("audit_log.action", "=", filters.action));
  if (filters.connection) conditions.push(jsonArrayHasAny("audit_log.connections", [filters.connection]));
  if (filters.errorsOnly) conditions.push(eb("audit_log.error", "is not", null));
  if (filters.from) conditions.push(eb("audit_log.created_at", ">=", filters.from));
  if (filters.to) conditions.push(eb("audit_log.created_at", "<=", filters.to));
  if (filters.beforeId !== undefined) conditions.push(eb("audit_log.id", "<", filters.beforeId));
  if (filters.scope) conditions.push(jsonArrayHasAny("audit_log.connections", filters.scope.connectionIds));
  return conditions;
}

const AUDIT_CONNECTION_NAMES =
  DIALECT === "postgres"
    ? sql<string | null>`(SELECT COALESCE(json_agg(COALESCE(c.label, c.name, je.value)), '[]')::text
          FROM ${AUDIT_CONNECTIONS_EACH}
          LEFT JOIN connections c ON c.id = je.value)`
    : sql<string | null>`(SELECT json_group_array(COALESCE(c.label, c.name, je.value))
          FROM ${AUDIT_CONNECTIONS_EACH}
          LEFT JOIN connections c ON c.id = je.value)`;

export async function listAudit(limit = 200, offset = 0, filters: AuditFilters = {}): Promise<AuditRow[]> {
  await logAudit.flush();
  return db()
    .selectFrom("audit_log")
    .leftJoin("users", "users.id", "audit_log.actor")
    .leftJoin("apps", "apps.id", "audit_log.app_id")
    .selectAll("audit_log")
    .select(["users.email as actor_email", "apps.name as app_name", AUDIT_CONNECTION_NAMES.as("connection_names")])
    .where((eb) => eb.and(auditConditions(eb, filters)))
    .orderBy("audit_log.id", "desc")
    .limit(limit)
    .offset(offset)
    .execute();
}

const AUDIT_READ_ACTIONS = ["browse", "query", "query_cached", "federated_query", "mongo_query"];

let writesSincePrune = 0;

async function maybePruneAudit(writes: number): Promise<void> {
  if (AUDIT_PRUNE_EVERY_N_WRITES <= 0) return;
  writesSincePrune += writes;
  if (writesSincePrune < AUDIT_PRUNE_EVERY_N_WRITES) return;
  writesSincePrune = 0;
  try {
    await once(pruneAuditRows);
  } catch {}
}

function cutoff(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString().replace("T", " ").slice(0, 19);
}

export async function pruneAudit(): Promise<number> {
  await logAudit.flush();
  return once(pruneAuditRows);
}

async function pruneAuditRows(): Promise<number> {
  const before = await countAuditRows();
  if (before === 0) return 0;

  let removed = 0;
  if (AUDIT_READ_RETENTION_DAYS > 0) {
    const result = await db()
      .deleteFrom("audit_log")
      .where("created_at", "<", cutoff(AUDIT_READ_RETENTION_DAYS))
      .where("error", "is", null)
      .where("action", "in", AUDIT_READ_ACTIONS)
      .executeTakeFirst();
    removed += Number(result.numDeletedRows);
  }
  if (AUDIT_WRITE_RETENTION_DAYS > 0) {
    const result = await db()
      .deleteFrom("audit_log")
      .where("created_at", "<", cutoff(AUDIT_WRITE_RETENTION_DAYS))
      .where((eb) => eb.or([eb("error", "is not", null), eb("action", "not in", AUDIT_READ_ACTIONS)]))
      .executeTakeFirst();
    removed += Number(result.numDeletedRows);
  }

  if (AUDIT_MAX_ROWS > 0) {
    const excess = before - removed - AUDIT_MAX_ROWS;
    if (excess > 0) {
      const oldestReads = db()
        .selectFrom("audit_log")
        .select("id")
        .where("error", "is", null)
        .where("action", "in", AUDIT_READ_ACTIONS)
        .orderBy("id")
        .limit(excess);
      const result = await db().deleteFrom("audit_log").where("id", "in", oldestReads).executeTakeFirst();
      removed += Number(result.numDeletedRows);
    }
  }

  if (DIALECT === "sqlite" && removed > 0 && removed / before >= AUDIT_VACUUM_THRESHOLD) {
    await sql`VACUUM`.execute(db());
  }
  return removed;
}

async function countAuditRows(filters: AuditFilters = {}): Promise<number> {
  const row = await db()
    .selectFrom("audit_log")
    .select((eb) => eb.fn.countAll().as("n"))
    .where((eb) => eb.and(auditConditions(eb, filters)))
    .executeTakeFirst();
  return Number(row?.n ?? 0);
}

export async function countAudit(filters: AuditFilters = {}): Promise<number> {
  await logAudit.flush();
  return countAuditRows(filters);
}
