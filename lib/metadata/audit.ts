import { sql, type Expression, type ExpressionBuilder, type Insertable, type SqlBool } from "kysely";
import type { AuditRow } from "@/lib/types";
import {
  AUDIT_BATCH_SIZE,
  AUDIT_FLUSH_INTERVAL,
  AUDIT_MAX_ROWS,
  AUDIT_PRUNE_EVERY_N_WRITES,
  AUDIT_READ_RETENTION_DAYS,
  AUDIT_VACUUM_THRESHOLD,
  AUDIT_WRITE_RETENTION_DAYS,
} from "@/config";
import { createBatcher } from "@/lib/batcher";
import { createGlobal } from "@/lib/global";
import { once } from "@/lib/promise";
import { isDateOnly, dayStart, dayEnd } from "@/lib/date";
import { logger } from "@/lib/logger";
import { DIALECT, db, jsonEach, likeEscape, transaction } from "@/lib/metadata";
import type { AuditLogTable, Database as MetadataSchema } from "./schema";

const SYSTEM_ACTOR = "system";

type AuditInsertRow = Insertable<AuditLogTable>;

const AUDIT_INSERT_CHUNK = 500;

const auditBatch = createGlobal("metadata.audit.batch", () =>
  createBatcher<AuditInsertRow>({
    size: AUDIT_BATCH_SIZE,
    intervalMs: AUDIT_FLUSH_INTERVAL,
    flush: writeAuditRows,
    onError: (err, rows) => logger.error({ err, rows: rows.length, component: "audit" }, "failed to write audit rows"),
  }),
);

function writeAuditRows(rows: AuditInsertRow[]): Promise<void> {
  return transaction.escape(async () => {
    for (let i = 0; i < rows.length; i += AUDIT_INSERT_CHUNK) {
      await db()
        .insertInto("audit_log")
        .values(rows.slice(i, i + AUDIT_INSERT_CHUNK))
        .execute();
    }
    await maybePruneAudit(rows.length);
  });
}

export interface AuditEntry {
  actor?: string;
  action: string;
  sql?: string | null;
  connections?: string[] | null;
  rowCount?: number | null;
  durationMs?: number | null;
  error?: string | null;
}

export function logAudit(entry: AuditEntry): void {
  auditBatch.add({
    actor: entry.actor || SYSTEM_ACTOR,
    action: entry.action,
    sql: entry.sql ?? null,
    connections: entry.connections ? JSON.stringify(entry.connections) : null,
    row_count: entry.rowCount ?? null,
    duration_ms: entry.durationMs == null ? null : Math.round(entry.durationMs),
    error: entry.error ?? null,
  });
}

export namespace logAudit {
  export function flush(): Promise<void> {
    return auditBatch.flush();
  }
}

export interface AuditFilters {
  actor?: string;
  action?: string;
  connection?: string;
  errorsOnly?: boolean;

  from?: string;
  to?: string;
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
  if (filters.connection) {
    conditions.push(sql<SqlBool>`audit_log.connections LIKE ${`%"${likeEscape(filters.connection)}"%`} ESCAPE '\\'`);
  }
  if (filters.errorsOnly) conditions.push(eb("audit_log.error", "is not", null));
  if (filters.from) conditions.push(eb("audit_log.created_at", ">=", isDateOnly(filters.from) ? dayStart(filters.from) : filters.from));
  if (filters.to) conditions.push(eb("audit_log.created_at", "<=", isDateOnly(filters.to) ? dayEnd(filters.to) : filters.to));
  if (filters.scope) {
    const { connectionIds } = filters.scope;
    conditions.push(
      connectionIds.length === 0
        ? sql<SqlBool>`1 = 0`
        : sql<SqlBool>`EXISTS (SELECT 1 FROM ${AUDIT_CONNECTIONS_EACH} WHERE je.value IN (${sql.join(connectionIds)}))`,
    );
  }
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
    .selectAll("audit_log")
    .select(["users.email as actor_email", AUDIT_CONNECTION_NAMES.as("connection_names")])
    .where((eb) => eb.and(auditConditions(eb, filters)))
    .orderBy("audit_log.id", "desc")
    .limit(limit)
    .offset(offset)
    .execute();
}

const AUDIT_READ_ACTIONS = ["query", "query_cached", "federated_query", "mongo_query"];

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
    const remaining = before - removed;
    if (remaining > AUDIT_MAX_ROWS) {
      const latest = await db()
        .selectFrom("audit_log")
        .select((eb) => eb.fn.max("id").as("maxId"))
        .executeTakeFirst();
      if (latest?.maxId != null) {
        const result = await db()
          .deleteFrom("audit_log")
          .where("id", "<=", Number(latest.maxId) - AUDIT_MAX_ROWS)
          .executeTakeFirst();
        removed += Number(result.numDeletedRows);
      }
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
