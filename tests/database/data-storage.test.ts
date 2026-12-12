import { describe, it, expect, beforeAll } from "vitest";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { DuckDBInstance } from "@duckdb/node-api";
import type { ConnectionInput } from "@/lib/types";
import { NEVER_ABORTED } from "@/lib/timeout";
import { testMetadataUrl } from "../support/metadata-url";

const dataRoot = mkdtempSync(join(tmpdir(), "lizard-data-root-"));
mkdirSync(join(dataRoot, "lake", "orders"), { recursive: true });
writeFileSync(join(dataRoot, "lake", "orders", "part-0.csv"), "id,total\n1,10\n");
writeFileSync(join(dataRoot, "lake", "readme.txt"), "hello");

process.env.LIZARD_METADATA_URL = await testMetadataUrl("data-storage");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";
process.env.LIZARD_DATA_ROOT = pathToFileURL(dataRoot).href;

const store = await import("@/lib/metadata/store");
const storages = await import("@/lib/data-storage/store");
const { listStorageFiles, storageSecretSql } = await import("@/lib/data-storage/duckdb");
const { introspectFile } = await import("@/app/api/database/duckdb/introspect");
const { DuckdbFileClient } = await import("@/app/api/database/duckdb/client");
const { probeStorageConnection } = await import("@/app/api/database/duckdb/pool");
const { runFederated } = await import("@/lib/federation/duckdb");
const { parseConnectionUri } = await import("@/lib/parse-uri");

async function writeDeltaTable(path: string, columns: string, select: string): Promise<void> {
  const instance = await DuckDBInstance.create(":memory:");
  const session = await instance.connect();
  try {
    await session.run("INSTALL delta; LOAD delta;");
    await session.run(`ATTACH '${path}' AS target (TYPE delta)`);
    await session.run(`CREATE TABLE target.target (${columns})`);
    await session.run(`INSERT INTO target.target ${select}`);
  } finally {
    session.disconnectSync();
    instance.closeSync();
  }
}

function probe(host: string, database: string, options: string | null = null): Promise<string | null> {
  return probeStorageConnection({ host, database, options }, { signal: NEVER_ABORTED });
}

function deltaConnection(name: string, host: string): ConnectionInput {
  return {
    name,
    engine: "duckdb",
    host,
    port: 0,
    database: name,
    readUser: "",
    readPassword: "",
    writeUser: null,
    writePassword: null,
    ssl: false,
    allowedSchemas: null,
    options: null,
    disabled: false,
    readOnly: true,
  };
}

describe("data storage", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("keeps secrets encrypted at rest and only reports whether one is saved", async () => {
    const s = await storages.addStorage({
      name: "lake_s3",
      provider: "s3",
      location: "s3://acme-lake/warehouse",
      secret: { keyId: "AKIA1", secret: "very-secret" },
    });
    expect(s.location).toBe("s3://acme-lake/warehouse/");
    const raw = await store.statement("SELECT secret FROM storages WHERE id = ?").get<{ secret: string }>(s.id);
    expect(raw?.secret).not.toContain("very-secret");
    expect(s.secret.secret).toBe("very-secret");
    const summary = storages.summarizeStorage(s);
    expect(summary).toMatchObject({ keyId: "AKIA1", hasSecret: true });
    expect(JSON.stringify(summary)).not.toContain("very-secret");
  });

  it("keeps a saved secret when an edit leaves it blank", async () => {
    const s = await storages.addStorage({ name: "keep_secret", provider: "s3", location: "s3://keep/", secret: { keyId: "k", secret: "s1" } });
    const updated = await storages.updateStorage(s.id, { label: "Kept", secret: { keyId: "k2" } });
    expect(updated.secret).toEqual({ keyId: "k2", secret: "s1" });
    expect(updated.label).toBe("Kept");
  });

  it("refuses a duplicate name and a location without a bucket", async () => {
    await storages.addStorage({ name: "dupe", provider: "gcs", location: "gs://bucket-a/" });
    await expect(storages.addStorage({ name: "dupe", provider: "gcs", location: "gs://bucket-b/" })).rejects.toThrow("already exists");
    await expect(storages.addStorage({ name: "no_bucket", provider: "s3", location: "s3://" })).rejects.toThrow("bucket");
    await expect(storages.addStorage({ name: "wrong_scheme", provider: "azure", location: "s3://x/" })).rejects.toThrow("az://");
  });

  it("only allows local folders inside LIZARD_DATA_ROOT", async () => {
    await expect(storages.addStorage({ name: "outside", provider: "local", location: tmpdir() })).rejects.toThrow("LIZARD_DATA_ROOT");
    const s = await storages.addStorage({ name: "local_lake", provider: "local", location: join(dataRoot, "lake") });
    expect(s.location).toBe(`${join(dataRoot, "lake")}/`);
    const relative = await storages.addStorage({ name: "relative_lake", provider: "local", location: "./lake/orders" });
    expect(relative.location).toBe(`${join(dataRoot, "lake", "orders")}/`);
    await expect(storages.addStorage({ name: "escapes", provider: "local", location: "../elsewhere" })).rejects.toThrow("LIZARD_DATA_ROOT");
  });

  it("resolves scheme://<storage>/<path> to the storage and its full location", async () => {
    await storages.addStorage({ name: "Lake_S3", provider: "s3", location: "s3://url-lake/warehouse/" });
    const resolved = await storages.resolveStorageUrl("delta://Lake_S3/sales/orders");
    expect(resolved.storage.name).toBe("Lake_S3");
    expect(resolved.url).toBe("s3://url-lake/warehouse/sales/orders");
    expect((await storages.resolveStorageUrl("parquet://Lake_S3/events/")).url).toBe("s3://url-lake/warehouse/events/");
    expect((await storages.resolveStorageUrl("delta://Lake_S3")).url).toBe("s3://url-lake/warehouse/");
    expect((await storages.resolveStorageUrl("csv://local_lake/orders/part-0.csv")).url).toBe(join(dataRoot, "lake", "orders", "part-0.csv"));
  });

  it("treats an unknown or renamed storage like an unknown host", async () => {
    await expect(storages.resolveStorageUrl("delta://lake_S3/sales")).rejects.toThrow('Storage "lake_S3" not found');
    await expect(storages.resolveStorageUrl("delta://nowhere/sales")).rejects.toThrow('Storage "nowhere" not found');
    const s = await storages.addStorage({ name: "to_rename", provider: "s3", location: "s3://renamed/" });
    await storages.updateStorage(s.id, { name: "renamed" });
    await expect(storages.resolveStorageUrl("delta://to_rename/x")).rejects.toThrow('Storage "to_rename" not found');
    await expect(storages.resolveStorageUrl(`delta://${s.id}/x`)).rejects.toThrow("not found");
    await storages.deleteStorage(s.id);
    await expect(storages.resolveStorageUrl("delta://renamed/x")).rejects.toThrow('Storage "renamed" not found');
  });

  it("keeps resolved paths inside the storage", async () => {
    expect((await storages.resolveStorageUrl("delta://Lake_S3/a/../../../etc")).url).toBe("s3://url-lake/warehouse/etc");
    expect((await storages.resolveStorageUrl("delta://Lake_S3/%2e%2e/%2e%2e/etc")).url).toBe("s3://url-lake/warehouse/etc");
    await expect(storages.resolveStorageUrl("delta://Lake_S3/..%2F..%2Fetc")).rejects.toThrow("Invalid path segment");
    await expect(storages.resolveStorageUrl("delta:///sales")).rejects.toThrow("must name a storage");
  });

  it("lists files under a local folder through DuckDB", async () => {
    const s = (await storages.getStorage("local_lake"))!;
    const files = await listStorageFiles(s, AbortSignal.timeout(20_000));
    expect(files).toEqual(["orders/part-0.csv", "readme.txt"]);
  });
});

describe("storage secrets for DuckDB", () => {
  const base = { id: "0193-ab", name: "x", label: null, createdAt: "", options: {}, secret: {} };

  it("scopes an S3 secret to the location and splits the endpoint's scheme", () => {
    const sql = storageSecretSql({
      ...base,
      provider: "s3",
      location: "s3://lake/wh/",
      options: { region: "eu-west-1", endpoint: "https://minio.internal:9000/", urlStyle: "path" },
      secret: { keyId: "k", secret: "it's" },
    });
    expect(sql).toBe(
      `CREATE OR REPLACE SECRET "storage_0193_ab" (TYPE s3, KEY_ID 'k', SECRET 'it''s', REGION 'eu-west-1', ENDPOINT 'minio.internal:9000', URL_STYLE 'path', USE_SSL true, SCOPE 's3://lake/wh/')`,
    );
  });

  it("needs no secret for local folders or an Azure storage without a connection string", () => {
    expect(storageSecretSql({ ...base, provider: "local", location: "/data/" })).toBeNull();
    expect(storageSecretSql({ ...base, provider: "azure", location: "az://c/" })).toBeNull();
  });
});

describe("Delta Lake connections", () => {
  it("loads every Delta table under the path as a view, locked to that folder", async () => {
    await writeDeltaTable(join(dataRoot, "delta", "orders"), "id BIGINT, total BIGINT", "SELECT range, range * 10 FROM range(5)");
    await writeDeltaTable(join(dataRoot, "delta", "customers"), "id BIGINT, name VARCHAR", "SELECT 1, 'Ada'");
    await storages.addStorage({ name: "delta_local", provider: "local", location: dataRoot });
    const conn = await store.addConnection(deltaConnection("shop_lake", "delta://delta_local/delta"));

    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    const tables = catalog.schemas[0]!.tables;
    expect(tables.map((t) => t.name)).toEqual(["customers", "orders"]);
    expect(tables.find((t) => t.name === "orders")!.columns.map((c) => c.name)).toEqual(["id", "total"]);

    const client = new DuckdbFileClient(conn);
    const signal = AbortSignal.timeout(20_000);
    const { rows } = await client.query("SELECT count(*) AS n, sum(total) AS total FROM orders", undefined, { signal });
    expect(rows.map((r) => [Number(r.n), Number(r.total)])).toEqual([[5, 100]]);

    const outside = join(dataRoot, "lake", "orders", "part-0.csv");
    await expect(client.query(`SELECT * FROM read_csv('${outside}')`, undefined, { signal })).rejects.toThrow("Permission");

    const joined = "SELECT c.name, count(*) AS n FROM shop_lake.main.orders o JOIN shop_lake.main.customers c ON o.id = c.id GROUP BY c.name";
    const federated = await runFederated([conn], joined, joined, { signal });
    expect(federated.rows.map((r) => [r.name, Number(r.n)])).toEqual([["Ada", 1]]);
    const escape = `SELECT * FROM read_csv('${outside}')`;
    await expect(runFederated([conn], escape, escape, { signal })).rejects.toThrow("Permission");
    await store.deleteConnection(conn.id);
  });

  it("reports a missing storage or an empty path when testing", async () => {
    expect(await probe("delta://delta_local/delta/orders", "orders")).toBeNull();
    expect(await probe("delta://delta_local/lake", "lake")).toContain("No Delta tables");
    expect(await probe("delta://nowhere/delta", "delta")).toContain('Storage "nowhere" not found');
  });

  it("skips a table it can't read instead of failing the whole connection", async () => {
    const root = join(dataRoot, "mixed");
    await writeDeltaTable(join(root, "orders"), "id BIGINT", "SELECT 1");
    mkdirSync(join(root, "payroll", "_delta_log"), { recursive: true });
    writeFileSync(join(root, "payroll", "_delta_log", "00000000000000000000.json"), "not a delta log");
    const conn = await store.addConnection(deltaConnection("mixed_lake", "delta://delta_local/mixed"));

    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas[0]!.tables.map((t) => t.name)).toEqual(["orders"]);
    expect(await probe("delta://delta_local/mixed/payroll", "payroll")).not.toBeNull();
    await store.deleteConnection(conn.id);
  });
});

describe("duckdb:// storage files", () => {
  const files = join(dataRoot, "files");
  const outside = join(dataRoot, "lake", "orders", "part-0.csv");

  beforeAll(async () => {
    mkdirSync(join(files, "events"), { recursive: true });
    writeFileSync(join(files, "orders.csv"), "id,total\n1,10\n2,20\n");
    const instance = await DuckDBInstance.create(":memory:");
    const session = await instance.connect();
    try {
      await session.run("INSTALL excel; LOAD excel;");
      await session.run(`COPY (SELECT 1 AS id, 'a' AS kind) TO '${join(files, "events", "a.parquet")}' (FORMAT parquet)`);
      await session.run(`COPY (SELECT 2 AS id, 'b' AS kind) TO '${join(files, "events", "b.parquet")}' (FORMAT parquet)`);
      await session.run(`COPY (SELECT range AS id, 'n' || range AS name FROM range(3)) TO '${join(files, "book.xlsx")}' (FORMAT xlsx, HEADER true, SHEET 'People')`);
      await session.run(`ATTACH '${join(files, "app.duckdb")}' AS app`);
      await session.run("CREATE TABLE app.main.accounts AS SELECT 7 AS id");
      await session.run("DETACH app");
    } finally {
      session.disconnectSync();
      instance.closeSync();
    }
    await storages.addStorage({ name: "files_local", provider: "local", location: files });
  });

  async function rowsOf(host: string, sql: string): Promise<Record<string, unknown>[]> {
    const parsed = parseConnectionUri(host)!;
    const conn = await store.addConnection({
      ...deltaConnection(`f_${Math.random().toString(36).slice(2, 8)}`, parsed.host),
      database: parsed.database,
      options: parsed.options,
    });
    try {
      const client = new DuckdbFileClient(conn);
      const signal = AbortSignal.timeout(20_000);
      await expect(client.query(`SELECT * FROM read_csv('${outside}')`, undefined, { signal })).rejects.toThrow("Permission");
      return (await client.query(sql, undefined, { signal })).rows;
    } finally {
      await store.deleteConnection(conn.id);
    }
  }

  it("reads a CSV file in place", async () => {
    const rows = await rowsOf("duckdb://files_local/orders.csv", "SELECT sum(total) AS total FROM orders");
    expect(Number(rows[0]!.total)).toBe(30);
  });

  it("reads every file matching a * pattern as one table", async () => {
    const rows = await rowsOf("duckdb://files_local/events/*.parquet", "SELECT string_agg(kind, '' ORDER BY id) AS kinds FROM events");
    expect(rows[0]!.kinds).toBe("ab");
  });

  it("copies each sheet of an Excel workbook into a table", async () => {
    const rows = await rowsOf("duckdb://files_local/book.xlsx", "SELECT count(*) AS n FROM \"People\"");
    expect(Number(rows[0]!.n)).toBe(3);
  });

  it("opens a .duckdb file read-only", async () => {
    const rows = await rowsOf("duckdb://files_local/app.duckdb", "SELECT id FROM accounts");
    expect(rows.map((r) => Number(r.id))).toEqual([7]);
  });

  it("refuses unsupported files and patterns over copied formats", async () => {
    const { assertStorageConnection } = await import("@/app/api/database/duckdb/storage-tables");
    await expect(assertStorageConnection("duckdb://files_local/notes.txt")).rejects.toThrow("Unsupported file");
    await expect(assertStorageConnection("duckdb://files_local/*.xlsx")).rejects.toThrow("matched with *");
  });

  it("names the connection URL, not the server path, when a copied file is missing", async () => {
    const message = await probe("duckdb://files_local/missing.xlsx", "missing.xlsx");
    expect(message).toBe("File not found at duckdb://files_local/missing.xlsx");
  });
});

describe("copied storage files", () => {
  it("rebuild their copy when the file changes, even while the connection stays loaded", async () => {
    const dir = join(dataRoot, "copied");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "people.json");
    writeFileSync(file, JSON.stringify([{ id: 1 }]));
    await storages.addStorage({ name: "copied_local", provider: "local", location: dir });
    const parsed = parseConnectionUri("duckdb://copied_local/people.json")!;
    const conn = await store.addConnection({ ...deltaConnection("copied_people", parsed.host), database: parsed.database });
    try {
      const client = new DuckdbFileClient(conn);
      const signal = AbortSignal.timeout(20_000);
      const count = async () => Number((await client.query("SELECT count(*) AS n FROM people", undefined, { signal })).rows[0]!.n);
      expect(await count()).toBe(1);
      writeFileSync(file, JSON.stringify([{ id: 1 }, { id: 2 }, { id: 3 }]));
      expect(await count()).toBe(3);
    } finally {
      await store.deleteConnection(conn.id);
    }
  });
});
