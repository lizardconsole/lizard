// Smoke test for the AI planning agent's preview_data tool
// (app/api/ai/tools/preview-data.ts) against the docker-compose demo fleet —
// covers all three engines via getClient (app/api/database/index.ts):
// postgres/mysql get a native pooled client, mongo gets MongoDuckdbClient
// (app/api/database/mongo/duckdb-client.ts), backed by the pooled duckdb
// federation instance in mongo/duckdb-pool.ts.
// Requires: `docker compose up -d --wait` (users-db on 54321, support-db on
// 33061, mongo on 27018).
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import Papa from "papaparse";
import { NEVER_ABORTED } from "@/lib/timeout";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-test-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const { initMetadataDb, addConnection } = await import("@/lib/metadata/store");
const { createPreviewDataTool } = await import("@/app/api/ai/tools/preview-data");
const { getCatalog } = await import("@/lib/introspect/catalog");

// A stand-in for the fields generateText's real tool loop would supply —
// this test calls execute() directly instead of driving a full agent loop.
// abortSignal must be real: preview-data.ts asserts it's present.
const harness = { toolCallId: "test", messages: [], abortSignal: NEVER_ABORTED } as any;

let preview: (input: Record<string, unknown>) => Promise<string>;

function rowsFrom(output: string): Record<string, string>[] {
  const csv = output.slice(output.indexOf("```csv") + 6, output.lastIndexOf("```"));
  return Papa.parse<Record<string, string>>(csv.trim(), { header: true }).data;
}

beforeAll(() => {
  initMetadataDb();
  addConnection({
    name: "users_service",
    engine: "postgres",
    host: "localhost",
    port: 54321,
    database: "users_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    ssl: false,
    allowedSchemas: null,
    options: null,
  });
  addConnection({
    name: "support_service",
    engine: "mysql",
    host: "localhost",
    port: 33061,
    database: "support_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    ssl: false,
    allowedSchemas: null,
    options: null,
  });
  addConnection({
    name: "events_service",
    engine: "mongo",
    host: "localhost",
    port: 27018,
    database: "events_service",
    readUser: "lizard_read",
    readPassword: "lizard_read",
    writeUser: "lizard_write",
    writePassword: "lizard_write",
    ssl: false,
    allowedSchemas: null,
    options: null,
  });
});

beforeAll(async () => {
  const catalog = await getCatalog({ scope: ["users_service", "support_service", "events_service"] });
  const previewDataTool = createPreviewDataTool(catalog);
  preview = async (input: Record<string, unknown>): Promise<string> =>
    String(await previewDataTool.execute!(input as any, harness));
});

describe("preview_data tool", () => {
  it("pages postgres rows", async () => {
    const first = await preview({ connection: "users_service", schema: "public", table: "customers" });
    expect(first).toMatch(/^Rows 0-4 from public\.customers:/);
    expect(rowsFrom(first)).toHaveLength(5);

    const second = await preview({ connection: "users_service", schema: "public", table: "customers", offset: 5 });
    expect(second).toMatch(/^Rows 5-9 from public\.customers:/);
  });

  it("pages mysql rows, defaulting the schema to the database name", async () => {
    const res = await preview({ connection: "support_service", table: "tickets", limit: 10 });
    expect(res).toMatch(/^Rows 0-9 from support_service\.tickets:/);
    expect(rowsFrom(res)).toHaveLength(10);
  });

  it("pages mongo rows through the duckdb federation engine", async () => {
    const res = await preview({ connection: "events_service", table: "page_views", limit: 10 });
    expect(res).toMatch(/^Rows 0-9 from events_service\.page_views:/);
    const rows = rowsFrom(res) as Record<string, unknown>[];
    expect(rows).toHaveLength(10);
    expect(rows[0]).toHaveProperty("customer_id");
    expect(rows[0]).toHaveProperty("path");
  }, 30_000);

  it("reports an empty page instead of erroring, for a federated (mongo) table too", async () => {
    const res = await preview({ connection: "events_service", table: "page_views", offset: 10_000 });
    expect(res).toContain("No rows returned");
  }, 30_000);

  it("reports an unknown connection cleanly", async () => {
    const res = await preview({ connection: "nope", table: "whatever" });
    expect(res).toBe('Connection "nope" is not in scope for this query.');
  });
});
