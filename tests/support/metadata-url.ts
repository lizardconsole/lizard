import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pg from "pg";

export const TEST_DATABASE_PREFIX = "lizard_test_";

export async function testMetadataUrl(name: string): Promise<string> {
  const server = process.env.LIZARD_TEST_POSTGRES_URL;
  if (!server) return `sqlite://${join(mkdtempSync(join(tmpdir(), `lizard-${name}-`)), "meta.sqlite")}`;

  const database = `${TEST_DATABASE_PREFIX}${name.replace(/\W/g, "_")}_${process.pid}_${Math.random().toString(36).slice(2, 8)}`;
  const admin = new pg.Client({ connectionString: server });
  await admin.connect();
  try {
    await admin.query(`CREATE DATABASE "${database}"`);
  } finally {
    await admin.end();
  }
  const url = new URL(server);
  url.pathname = `/${database}`;
  return url.toString();
}
