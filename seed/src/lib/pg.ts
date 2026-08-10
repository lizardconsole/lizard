// Minimal Postgres helpers for a one-shot seeder — no pooling needed beyond
// max:1, correctness (transactions, chunked batches) over throughput.
import pg from "pg";

export function pgConnect(opts: { host: string; port: number; database: string; user: string; password: string }) {
  return new pg.Pool({ ...opts, max: 1 });
}

/** True if `schema.table` already exists — the seed-once presence check. */
export async function pgTableExists(pool: pg.Pool, schemaQualified: string): Promise<boolean> {
  const { rows } = await pool.query("SELECT to_regclass($1) AS t", [schemaQualified]);
  return rows[0].t !== null;
}

const CHUNK_SIZE = 500;

/** Multi-row INSERT, chunked and parameterized (no string-built literals). */
export async function pgInsertBatch(
  client: pg.PoolClient,
  table: string,
  columns: string[],
  rows: unknown[][],
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    const valuesSql = chunk
      .map((row, r) => `(${row.map((_, c) => `$${r * columns.length + c + 1}`).join(",")})`)
      .join(",");
    const params = chunk.flat();
    await client.query(
      `INSERT INTO ${table} (${columns.join(",")}) VALUES ${valuesSql}`,
      params as unknown[],
    );
  }
}

/** Runs `fn` inside BEGIN/COMMIT, rolling back on error. */
export async function pgTransaction<T>(pool: pg.Pool, fn: (client: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (err) {
    await client.query("ROLLBACK");
    throw err;
  } finally {
    client.release();
  }
}
