import { z } from "zod";
import type { ConnectionConfig, IndexApplyEvent, IndexInfo, IndexToApply, SchemaTable } from "@/lib/types";
import { abort, createBody, handler } from "@/lib/handler";
import { sse } from "@/lib/sse";
import { permission } from "@/lib/auth/permission";
import { errorMessage } from "@/lib/errors";
import { getConnectionCatalog, invalidateCatalog } from "@/lib/introspect/catalog";
import { schemaTables } from "@/lib/introspect/catalog-index";
import { createIndexSql, dropInvalidIndexSql, existingCoveringIndex, INDEX_APPLY_BATCH_SIZE, indexName } from "@/lib/ai/index-coverage";
import { getConnection } from "@/lib/metadata/store";
import { logAudit } from "@/lib/metadata/audit";
import { requestTimezone } from "@/lib/timezone";
import { qualifiedName } from "@/lib/utils";
import { getClient } from "@/app/api/database";
import { guardStream } from "../../sse";
import { SUPPORTED_ENGINES } from "../analyze";

const bodySchema = z.object({
  connection: z.string().min(1),
  concurrent: z.boolean().default(true),
  indexes: z
    .array(
      z.object({
        schema: z.string().nullable().default(null),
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

function findTable(tables: SchemaTable[], index: IndexToApply): SchemaTable | undefined {
  return tables.find((t) => t.schema === index.schema && t.name === index.table);
}

function namedIndex(tables: SchemaTable[], schema: string | null, name: string): IndexInfo | undefined {
  return tables.filter((t) => t.schema === schema).flatMap((t) => t.indexes.filter((index) => index.name === name))[0];
}

async function* applyIndexes({ conn, actor, body, signal }: ApplyJob): AsyncGenerator<IndexApplyEvent> {
  const catalog = await getConnectionCatalog(conn, true);
  const tables = schemaTables(catalog);
  const concurrent = conn.engine === "postgres" && body.concurrent;
  using client = await getClient(conn, "write", await requestTimezone(), { signal });
  if (conn.engine === "postgres") await client.query("SET statement_timeout = 0", undefined, { signal });
  try {
    for (const index of body.indexes) {
      const name = indexName(conn.engine, index.table, index.columns);
      const table = findTable(tables, index);
      if (!table) {
        yield { type: "skipped", name, reason: `Table ${qualifiedName(index.schema, index.table)} no longer exists` };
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
        yield { type: "skipped", name, reason: `An index named ${name} already exists in ${table.schema ?? conn.database}` };
        continue;
      }

      const sql = createIndexSql(conn.engine, table.schema, table.name, index.columns, name, { concurrent });
      yield { type: "applying", name };
      const started = Date.now();
      try {
        if (sameName?.invalid) await client.query(dropInvalidIndexSql(table.schema, name, { concurrent }), undefined, { signal });
        await client.query(sql, undefined, { signal });
        const duration = Date.now() - started;
        logAudit({ actor, action: "index_created", sql, connections: [conn.id], duration });
        yield { type: "applied", name, duration };
      } catch (e) {
        const message = errorMessage(e);
        logAudit({ actor, action: "index_created", sql, connections: [conn.id], duration: Date.now() - started, error: message });
        yield { type: "failed", name, message };
      }
    }
  } finally {
    if (conn.engine === "postgres")
      await client.query("RESET statement_timeout", undefined, { signal: new AbortController().signal }).catch(() => {});
    invalidateCatalog(conn.id);
  }
}

const getBody = createBody(bodySchema);

export const POST = handler(getBody, async function POST(req, body) {
  const user = await permission.connection(body.connection, "write");
  const conn = await getConnection(body.connection);
  abort.assert(conn, "Connection not found");
  if (conn.readOnly) abort.forbidden(`Connection "${conn.name}" is read-only`);
  if (!SUPPORTED_ENGINES.has(conn.engine)) abort.badRequest("Indexes can only be created on PostgreSQL and MySQL connections");
  return sse(guardStream(applyIndexes({ conn, actor: user.id, body, signal: req.signal })));
});
