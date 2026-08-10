// Minimal MySQL helpers for a one-shot seeder.
import mysql from "mysql2/promise";

export async function mysqlConnect(opts: {
  host: string;
  port: number;
  database: string;
  user: string;
  password: string;
}) {
  return mysql.createConnection(opts);
}

/** True if `table` already exists in the connected database. */
export async function mysqlTableExists(conn: mysql.Connection, table: string): Promise<boolean> {
  const [rows] = await conn.query("SHOW TABLES LIKE ?", [table]);
  return Array.isArray(rows) && rows.length > 0;
}

const CHUNK_SIZE = 500;

/** Multi-row INSERT, chunked. mysql2 expands a `?` bound to a nested array into a full VALUES list. */
export async function mysqlInsertBatch(
  conn: mysql.Connection,
  table: string,
  columns: string[],
  rows: unknown[][],
): Promise<void> {
  for (let i = 0; i < rows.length; i += CHUNK_SIZE) {
    const chunk = rows.slice(i, i + CHUNK_SIZE);
    await conn.query(`INSERT INTO ${table} (${columns.join(",")}) VALUES ?`, [chunk]);
  }
}

/** Runs `fn` inside a transaction, rolling back on error. */
export async function mysqlTransaction<T>(conn: mysql.Connection, fn: () => Promise<T>): Promise<T> {
  await conn.beginTransaction();
  try {
    const result = await fn();
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  }
}
