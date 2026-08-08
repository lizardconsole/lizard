// sakila (MySQL): the well-known Sakila (DVD rental) sample database,
// fetched from MySQL's own official source and loaded via `mysql`. Needs
// internet access on first boot only; any failure here is a graceful
// warn+skip.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { download } from "../lib/download.js";
import { mysqlConnect, mysqlTableExists } from "../lib/mysql.js";

export async function seedSakila(): Promise<void> {
  const conn = await mysqlConnect({
    host: "sakila-db",
    port: 3306,
    database: "sakila",
    user: "root",
    password: "root",
  });
  try {
    if (await mysqlTableExists(conn, "film")) {
      console.log("[seed] sakila: already seeded, skipping");
      return;
    }

    const tmp = mkdtempSync(join(tmpdir(), "sakila-"));
    try {
      await download("https://downloads.mysql.com/docs/sakila-db.tar.gz", join(tmp, "sakila.tar.gz"));
      execFileSync("tar", ["-xzf", join(tmp, "sakila.tar.gz"), "-C", tmp]);
      execFileSync("sh", [
        "-c",
        `mysql --skip-ssl -h sakila-db -u root -proot sakila < '${join(tmp, "sakila-db", "sakila-schema.sql")}' && ` +
          `mysql --skip-ssl -h sakila-db -u root -proot sakila < '${join(tmp, "sakila-db", "sakila-data.sql")}'`,
      ]);
      console.log("[seed] sakila: loaded");
    } catch (err) {
      console.warn(`[seed] sakila: WARNING: fetch/load failed (${(err as Error).message}) — sakila will be empty`);
    } finally {
      rmSync(tmp, { recursive: true, force: true });
    }

    // Read-only role, independent of whether the dataset above actually
    // loaded — nothing ever writes to this database.
    for (const stmt of [
      "CREATE USER IF NOT EXISTS 'lizard_read'@'%' IDENTIFIED BY 'lizard_read'",
      "GRANT SELECT ON sakila.* TO 'lizard_read'@'%'",
      "FLUSH PRIVILEGES",
    ]) {
      await conn.query(stmt);
    }
  } finally {
    await conn.end();
  }
}
