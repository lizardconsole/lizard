import pg from "pg";
import { TEST_DATABASE_PREFIX } from "./metadata-url";

export default async function setup(): Promise<void> {
  const server = process.env.LIZARD_TEST_POSTGRES_URL;
  if (!server) return;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  try {
    const { rows } = await admin.query<{ datname: string }>("SELECT datname FROM pg_database WHERE starts_with(datname, $1)", [
      TEST_DATABASE_PREFIX,
    ]);
    for (const { datname } of rows) await admin.query(`DROP DATABASE IF EXISTS "${datname}" WITH (FORCE)`);
  } finally {
    await admin.end();
  }
}
