// pagila (Postgres): the well-known Pagila (DVD rental) sample database,
// fetched from its official source and loaded via `psql` — unrelated to the
// custom cross-engine domain, just a big realistic dataset to browse. Needs
// internet access on first boot only; any failure here is a graceful
// warn+skip (this repo's own image includes pgvector, since upstream
// Pagila's schema now does `CREATE EXTENSION vector`).
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download } from "../lib/download.js";
import { pgConnect, pgTableExists } from "../lib/pg.js";

const BASE_URL = "https://raw.githubusercontent.com/devrimgunduz/pagila/master";

export async function seedPagila(): Promise<void> {
  const pool = pgConnect({
    host: "pagila-db",
    port: 5432,
    database: "pagila",
    user: "postgres",
    password: "postgres",
  });
  try {
    if (await pgTableExists(pool, "public.film")) {
      console.log("[seed] pagila: already seeded, skipping");
      return;
    }

    const tmp = mkdtempSync(join(tmpdir(), "pagila-"));
    const env = { ...process.env, PGPASSWORD: "postgres" };
    try {
      try {
        await download(`${BASE_URL}/pagila-schema.sql`, join(tmp, "schema.sql"));
        await download(`${BASE_URL}/pagila-data.sql`, join(tmp, "data.sql"));
        execFileSync(
          "psql",
          ["-v", "ON_ERROR_STOP=1", "-h", "pagila-db", "-U", "postgres", "-d", "pagila", "-f", join(tmp, "schema.sql")],
          { env },
        );
        execFileSync(
          "psql",
          ["-v", "ON_ERROR_STOP=1", "-h", "pagila-db", "-U", "postgres", "-d", "pagila", "-f", join(tmp, "data.sql")],
          { env },
        );
        console.log("[seed] pagila: loaded");
      } catch (err) {
        console.warn(`[seed] pagila: WARNING: fetch/load failed (${(err as Error).message}) — pagila will be empty`);
      }
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // Read-only role, independent of whether the dataset above actually
    // loaded — nothing ever writes to this database. Postgres has no
    // `CREATE ROLE IF NOT EXISTS`, so guard explicitly: without a successful
    // load, the `film` presence check above never passes, and a re-run would
    // otherwise hit "role already exists" every time.
    const { rows } = await pool.query("SELECT 1 FROM pg_roles WHERE rolname = 'lizard_read'");
    if (rows.length === 0) {
      await pool.query(`
        CREATE ROLE lizard_read LOGIN PASSWORD 'lizard_read';
        GRANT USAGE ON SCHEMA public TO lizard_read;
        GRANT SELECT ON ALL TABLES IN SCHEMA public TO lizard_read;
      `);
    }
  } finally {
    await pool.end();
  }
}
