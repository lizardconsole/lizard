import { z } from "zod";
import type { ConnectionConfig, IndexApplyEvent, IndexInfo, IndexToApply, TableInfo } from "@/lib/types";
import { fail } from "@/lib/api";
import { sse } from "@/lib/sse";
import { AuthError } from "@/lib/auth/session";
import { permission } from "@/lib/auth/permission";
import { errorMessage } from "@/lib/errors";
import { getConnectionCatalog, invalidateCatalog } from "@/lib/introspect/catalog";
import { createIndexSql, dropInvalidIndexSql, existingCoveringIndex, INDEX_APPLY_BATCH_SIZE, indexName } from "@/lib/ai/index-coverage";
import { getConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { requestTimezone } from "@/lib/timezone";
import { getClient } from "@/app/api/database";
import { guardStream } from "../../sse";
import { SUPPORTED_ENGINES } from "../analyze";

const bodySchema = z.object({
  connection: z.string().min(1),
  concurrent: z.boolean().default(true),
  indexes: z
    .array(
      z.object({
        schema: z.string().min(1),
        table: z.string().min(1),
        columns: z.array(z.string().min(1)).min(1).max(3),
      }),
    )
    .min(1)
    .max(INDEX_APPLY_BATCH_SIZE),
});

type ApplyBody = z.infer<typeof bodySchema>;

interface ApplyJob {
  conn: ConnectionConfig;
  actor: string;
  body: ApplyBody;
  signal: AbortSignal;
}

export const maxDuration = 300;

function findTable(tables: TableInfo[], index: IndexToApply): TableInfo | undefined {
  return tables.find((t) => t.schema === index.schema && t.name === index.table);
}

function namedIndex(tables: TableInfo[], schema: string, name: string): IndexInfo | undefined {
  return tables.filter((t) => t.schema === schema).flatMap((t) => t.indexes.filter((index) => index.name === name))[0];
}

async function* applyIndexes({ conn, actor, body, signal }: ApplyJob): AsyncGenerator<IndexApplyEvent> {
  const catalog = await getConnectionCatalog(conn, true);
  const tables = catalog.schemas.flatMap((s) => s.tables);
  const concurrent = conn.engine === "postgres" && body.concurrent;
  using client = await getClient(conn, "write", await requestTimezone(), { signal });
  if (conn.engine === "postgres") await client.query("SET statement_timeout = 0", undefined, { signal });
  try {
    for (const index of body.indexes) {
      const name = indexName(conn.engine, index.table, index.columns);
      const table = findTable(tables, index);
      if (!table) {
        yield { type: "skipped", name, reason: `Table ${index.schema}.${index.table} no longer exists` };
        continue;
      }
      const missing = index.columns.filter((column) => !table.columns.some((c) => c.name === column));
      if (missing.length > 0) {
        yield { type: "skipped", name, reason: `Unknown column ${missing.join(", ")}` };
        continue;
      }
      const existing = existingCoveringIndex(table, index.columns);
      if (existing) {
        yield { type: "skipped", name, reason: `Already covered by ${existing}` };
        continue;
      }
      const sameName = namedIndex(tables, table.schema, name);
      if (sameName && !sameName.invalid) {
        yield { type: "skipped", name, reason: `An index named ${name} already exists in ${table.schema}` };
        continue;
      }

      const sql = createIndexSql(conn.engine, table.schema, table.name, index.columns, name, { concurrent });
      yield { type: "applying", name };
      const started = Date.now();
      try {
        if (sameName?.invalid) await client.query(dropInvalidIndexSql(table.schema, name, { concurrent }), undefined, { signal });
        await client.query(sql, undefined, { signal });
        const durationMs = Date.now() - started;
        logAudit({ actor, action: "index_created", sql, connections: [conn.id], durationMs });
        yield { type: "applied", name, durationMs };
      } catch (e) {
        const message = errorMessage(e);
        logAudit({ actor, action: "index_created", sql, connections: [conn.id], durationMs: Date.now() - started, error: message });
        yield { type: "failed", name, message };
      }
    }
  } finally {
    if (conn.engine === "postgres")
      await client.query("RESET statement_timeout", undefined, { signal: new AbortController().signal }).catch(() => {});
    invalidateCatalog(conn.id);
  }
}

export async function POST(req: Request) {
  try {
    const body = bodySchema.parse(await req.json());
    const user = await permission.connection(body.connection, "write");
    const conn = await getConnection(body.connection);
    if (!conn) return fail(new Error("Connection not found"));
    if (conn.readOnly) throw new AuthError(`Connection "${conn.name}" is read-only`, 403);
    if (!SUPPORTED_ENGINES.has(conn.engine)) throw new AuthError("Indexes can only be created on PostgreSQL and MySQL connections", 400);
    return sse(guardStream(applyIndexes({ conn, actor: user.id, body, signal: req.signal })));
  } catch (e) {
    return fail(e);
  }
}
