import { describe, it, expect, beforeAll, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { gzipSync } from "node:zlib";
import { DuckDBInstance } from "@duckdb/node-api";
import type { ConnectionInput, TableInfo } from "@/lib/types";
import { NEVER_ABORTED } from "@/lib/timeout";
import { lakeLayoutOption } from "@/lib/connection-files";
import { storageUrlLabel } from "@/lib/data-storage/location-rules";
import { testMetadataUrl } from "../support/metadata-url";

vi.mock("@/lib/auth/permission", () => ({ permission: Object.assign(vi.fn(), { metadata: vi.fn() }) }));
vi.mock("@/lib/timezone", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/timezone")>()),
  requestTimezone: async () => "UTC",
}));

const dataRoot = mkdtempSync(join(tmpdir(), "lizard-data-root-"));
mkdirSync(join(dataRoot, "lake", "orders"), { recursive: true });
writeFileSync(join(dataRoot, "lake", "orders", "part-0.csv"), "id,total\n1,10\n");
writeFileSync(join(dataRoot, "lake", "readme.txt"), "hello");

process.env.LIZARD_METADATA_URL = await testMetadataUrl("data-storage");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";
process.env.LIZARD_DATA_ROOT = pathToFileURL(dataRoot).href;

const store = await import("@/lib/metadata/store");
const storages = await import("@/lib/data-storage/store");
const { firstStorageFile, storageSecretSql } = await import("@/app/api/database/duckdb/storage/helpers");
const { introspectFile } = await import("@/app/api/database/duckdb/introspect");
const { DuckdbFileClient } = await import("@/app/api/database/duckdb/client");
const { probeStorageConnection, closePools } = await import("@/app/api/database/duckdb/pool");
const { invalidateLakeTables } = await import("@/app/api/database/duckdb/storage/tables");
const { invalidateCatalog } = await import("@/lib/introspect/catalog");
const { runFederated } = await import("@/lib/federation/duckdb");
const { parseConnectionUri } = await import("@/lib/parse-uri");

function fileLocation(path: string): string {
  return `${pathToFileURL(path).href}/`;
}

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

async function writeIcebergTable(path: string, select: string): Promise<void> {
  const instance = await DuckDBInstance.create(":memory:");
  const session = await instance.connect();
  try {
    await session.run("INSTALL iceberg; LOAD iceberg;");
    await session.run(`COPY (${select}) TO '${path}' (FORMAT iceberg)`);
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
    expect(s.location).toBe("s3://acme-lake/warehouse");
    const raw = await store.statement("SELECT secret FROM storages WHERE id = ?").get<{ secret: string }>(s.id);
    expect(raw?.secret).not.toContain("very-secret");
    expect(s.secret.secret).toBe("very-secret");
    const summary = storages.summarizeStorage(s);
    expect(summary).toMatchObject({ keyId: "AKIA1", hasSecret: true });
    expect(JSON.stringify(summary)).not.toContain("very-secret");
  });

  it("keeps a saved secret when an edit leaves it blank", async () => {
    const s = await storages.addStorage({
      name: "keep_secret",
      provider: "s3",
      location: "s3://keep/",
      secret: { keyId: "k", secret: "s1" },
    });
    const updated = await storages.updateStorage(s.id, { label: "Kept", secret: { keyId: "k2" } });
    expect(updated.secret).toEqual({ keyId: "k2", secret: "s1" });
    expect(updated.label).toBe("Kept");
  });

  it("refuses a duplicate name and a wrong scheme, and allows a whole account", async () => {
    const root = await storages.addStorage({ name: "whole_root", provider: "local", location: "" });
    expect(root.location).toBe(`file://${dataRoot}/`);
    expect((await storages.addStorage({ name: "s3_account", provider: "s3", location: "" })).location).toBe("s3://");
    expect((await storages.addStorage({ name: "az_account", provider: "azure", location: "az://" })).location).toBe("az://");
    await storages.addStorage({ name: "dupe", provider: "gcs", location: "gs://bucket-a/" });
    await expect(storages.addStorage({ name: "dupe", provider: "gcs", location: "gs://bucket-b/" })).rejects.toThrow("already exists");
    await expect(storages.addStorage({ name: "abfss_bare", provider: "azure", location: "abfss://" })).rejects.toThrow("container");
    await expect(storages.addStorage({ name: "wrong_scheme", provider: "azure", location: "s3://x/" })).rejects.toThrow("az://");
  });

  it("takes the bucket or container from the URL when a storage covers a whole account", async () => {
    expect((await storages.resolveStorageUrl("delta://az_account/sales-uat/orders")).url).toBe("az://sales-uat/orders");
    expect((await storages.resolveStorageUrl("delta://s3_account/lake/")).url).toBe("s3://lake/");
    await expect(storages.resolveStorageUrl("delta://az_account")).rejects.toThrow("must name a bucket or container");
  });

  it("joins the location and the path with exactly one slash, keeping both as saved", async () => {
    const noSlash = await storages.addStorage({ name: "s3_no_slash", provider: "s3", location: "s3://lake" });
    expect(noSlash.location).toBe("s3://lake");
    expect((await storages.resolveStorageUrl("delta://s3_no_slash/sales")).url).toBe("s3://lake/sales");
    expect((await storages.resolveStorageUrl("delta://s3_no_slash//sales")).url).toBe("s3://lake/sales");
    await storages.addStorage({ name: "s3_slash", provider: "s3", location: "s3://lake/" });
    expect((await storages.resolveStorageUrl("delta://s3_slash/sales")).url).toBe("s3://lake/sales");
    expect((await storages.resolveStorageUrl("delta://s3_slash//sales")).url).toBe("s3://lake/sales");
  });

  it("shows a storage URL with one slash between the storage and the path", () => {
    expect(storageUrlLabel("duckdb://data//lizard.sqlite")).toBe("duckdb://data/lizard.sqlite");
    expect(storageUrlLabel("duckdb://data/lizard.sqlite?header=2")).toBe("duckdb://data/lizard.sqlite?header=2");
    expect(storageUrlLabel("delta://lake")).toBe("delta://lake");
  });

  it("only allows local folders inside LIZARD_DATA_ROOT, saved as their full path", async () => {
    await expect(storages.addStorage({ name: "outside", provider: "local", location: fileLocation(tmpdir()) })).rejects.toThrow(
      "LIZARD_DATA_ROOT",
    );
    await expect(storages.addStorage({ name: "bare_path", provider: "local", location: "./lake" })).rejects.toThrow("file://");
    const s = await storages.addStorage({ name: "local_lake", provider: "local", location: fileLocation(join(dataRoot, "lake")) });
    expect(s.location).toBe(`file://${join(dataRoot, "lake")}/`);
    const relative = await storages.addStorage({ name: "relative_lake", provider: "local", location: "file://./lake/orders" });
    expect(relative.location).toBe(`file://${join(dataRoot, "lake", "orders")}`);
    await expect(storages.addStorage({ name: "escapes", provider: "local", location: "file://../elsewhere" })).rejects.toThrow(
      "LIZARD_DATA_ROOT",
    );
  });

  it("resolves scheme://<storage>/<path> to the storage and its full location", async () => {
    await storages.addStorage({ name: "Lake_S3", provider: "s3", location: "s3://url-lake/warehouse/" });
    const resolved = await storages.resolveStorageUrl("delta://Lake_S3/sales/orders");
    expect(resolved.storage.name).toBe("Lake_S3");
    expect(resolved.url).toBe("s3://url-lake/warehouse/sales/orders");
    expect((await storages.resolveStorageUrl("parquet://Lake_S3/events/")).url).toBe("s3://url-lake/warehouse/events/");
    expect((await storages.resolveStorageUrl("delta://Lake_S3")).url).toBe("s3://url-lake/warehouse/");
    expect((await storages.resolveStorageUrl("csv://local_lake/orders/part-0.csv")).url).toBe(
      join(dataRoot, "lake", "orders", "part-0.csv"),
    );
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

  it("refuses to rename a storage that connections use", async () => {
    const s = await storages.addStorage({ name: "in_use", provider: "local", location: fileLocation(join(dataRoot, "lake")) });
    const conn = await store.addConnection(deltaConnection("uses_storage", "delta://in_use/orders"));
    await expect(storages.updateStorage(s.id, { name: "renamed_use" })).rejects.toThrow("used by connections");
    await store.deleteConnection(conn.id);
    expect((await storages.updateStorage(s.id, { name: "renamed_use" })).name).toBe("renamed_use");
    await storages.deleteStorage(s.id);
  });

  it("keeps resolved paths inside the storage", async () => {
    expect((await storages.resolveStorageUrl("delta://Lake_S3/a/../../../etc")).url).toBe("s3://url-lake/warehouse/etc");
    expect((await storages.resolveStorageUrl("delta://Lake_S3/%2e%2e/%2e%2e/etc")).url).toBe("s3://url-lake/warehouse/etc");
    await expect(storages.resolveStorageUrl("delta://Lake_S3/..%2F..%2Fetc")).rejects.toThrow("Invalid path segment");
    await expect(storages.resolveStorageUrl("delta:///sales")).rejects.toThrow("must name a storage");
  });

  it("finds one file under a local folder through DuckDB", async () => {
    const s = (await storages.getStorage("local_lake"))!;
    const file = await firstStorageFile(s, AbortSignal.timeout(20_000));
    expect(["orders/part-0.csv", "readme.txt"]).toContain(file);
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
    await storages.addStorage({ name: "delta_local", provider: "local", location: fileLocation(dataRoot) });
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

    const joined =
      "SELECT c.name, count(*) AS n FROM shop_lake.main.orders o JOIN shop_lake.main.customers c ON o.id = c.id GROUP BY c.name";
    const federated = await runFederated([conn], joined, joined, { signal });
    expect(federated.rows.map((r) => [r.name, Number(r.n)])).toEqual([["Ada", 1]]);
    const escape = `SELECT * FROM read_csv('${outside}')`;
    await expect(runFederated([conn], escape, escape, { signal })).rejects.toThrow("Permission");
    await store.deleteConnection(conn.id);
  });

  it("reports a missing storage or an empty path when testing", async () => {
    expect(await probe("delta://delta_local/delta/orders", "orders")).toBeNull();
    expect(await probe("delta://delta_local/lake", "lake")).toContain("No Delta Lake tables");
    expect(await probe("delta://nowhere/delta", "delta")).toContain('Storage "nowhere" not found');
  });

  it("turns parent folders at any depth into schemas only with the Hive layout", async () => {
    const root = join(dataRoot, "nested");
    await writeDeltaTable(join(root, "customers"), "id BIGINT", "SELECT 1");
    await writeDeltaTable(join(root, "sales", "orders"), "id BIGINT", "SELECT 2");
    await writeDeltaTable(join(root, "sales", "refunds"), "id BIGINT", "SELECT 3");
    await writeDeltaTable(join(root, "archive.db", "refunds"), "id BIGINT", "SELECT 4");
    await writeDeltaTable(join(root, "deep", "eu", "orders"), "id BIGINT", "SELECT 5");

    const flat = await store.addConnection(deltaConnection("flat_lake", "delta://delta_local/nested"));
    const flatCatalog = await introspectFile(flat, { signal: NEVER_ABORTED });
    expect(flatCatalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([["main", ["customers"]]]);
    await store.deleteConnection(flat.id);

    const recursive = await store.addConnection({
      ...deltaConnection("recursive_lake", "delta://delta_local/nested"),
      options: lakeLayoutOption("recursive"),
    });
    const recursiveCatalog = await introspectFile(recursive, { signal: NEVER_ABORTED });
    expect(recursiveCatalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name).sort()])).toEqual([
      ["main", ["archive.db_refunds", "customers", "deep_eu_orders", "sales_orders", "sales_refunds"]],
    ]);
    await store.deleteConnection(recursive.id);

    const conn = await store.addConnection({
      ...deltaConnection("nested_lake", "delta://delta_local/nested"),
      options: lakeLayoutOption("hive"),
    });

    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([
      ["main", ["customers"]],
      ["archive", ["refunds"]],
      ["deep_eu", ["orders"]],
      ["sales", ["orders", "refunds"]],
    ]);

    const client = new DuckdbFileClient(conn);
    const signal = AbortSignal.timeout(20_000);
    const { rows } = await client.query(
      "SELECT (SELECT id FROM sales.refunds) AS s, (SELECT id FROM archive.refunds) AS a, (SELECT id FROM deep_eu.orders) AS d, (SELECT id FROM customers) AS c",
      undefined,
      { signal },
    );
    expect(rows.map((r) => [Number(r.s), Number(r.a), Number(r.d), Number(r.c)])).toEqual([[3, 4, 5, 1]]);

    await writeDeltaTable(join(root, "sales", "returns"), "id BIGINT", "SELECT 6");
    closePools(conn.id);
    invalidateCatalog(conn.id);
    const stale = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(stale.schemas.find((s) => s.name === "sales")?.tables.map((t) => t.name)).toEqual(["orders", "refunds"]);

    await invalidateLakeTables(conn);
    closePools(conn.id);
    invalidateCatalog(conn.id);
    const fresh = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(fresh.schemas.find((s) => s.name === "sales")?.tables.map((t) => t.name)).toEqual(["orders", "refunds", "returns"]);
    await store.deleteConnection(conn.id);
  });

  it("flattens nested folders in recursive layout and names a root table from its storage path", async () => {
    const root = join(dataRoot, "flat_paths");
    await writeDeltaTable(join(root, "sales", "orders", "current"), "id BIGINT", "SELECT 1");
    await writeDeltaTable(join(root, "single", "current"), "id BIGINT", "SELECT 2");
    const conn = await store.addConnection({
      ...deltaConnection("flat_paths", "delta://delta_local/flat_paths"),
      options: lakeLayoutOption("recursive"),
    });
    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name).sort()])).toEqual([
      ["main", ["sales_orders_current", "single_current"]],
    ]);

    const direct = await store.addConnection(deltaConnection("flat_direct", "delta://delta_local/flat_paths/single/current"));
    const directCatalog = await introspectFile(direct, { signal: NEVER_ABORTED });
    expect(directCatalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([["main", ["flat_paths_single_current"]]]);

    await store.deleteConnection(conn.id);
    await store.deleteConnection(direct.id);
  });

  it("keeps the shallower table when recursive names clash", async () => {
    const root = join(dataRoot, "collide");
    await writeDeltaTable(join(root, "a_b"), "id BIGINT", "SELECT 1");
    await writeDeltaTable(join(root, "a", "b"), "id BIGINT", "SELECT 2");
    const conn = await store.addConnection({
      ...deltaConnection("collide_lake", "delta://delta_local/collide"),
      options: lakeLayoutOption("recursive"),
    });
    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([["main", ["a_b"]]]);
    const client = new DuckdbFileClient(conn);
    const { rows } = await client.query("SELECT id FROM a_b", undefined, { signal: AbortSignal.timeout(20_000) });
    expect(rows.map((r) => Number(r.id))).toEqual([1]);
    await store.deleteConnection(conn.id);
  });

  it("ignores temporary folders whose names start with $", async () => {
    const root = join(dataRoot, "temp_lake");
    await writeDeltaTable(join(root, "orders"), "id BIGINT", "SELECT 1");
    await writeDeltaTable(join(root, "_$azuretmpfolder$", "transactions", "current"), "id BIGINT", "SELECT 2");
    await writeDeltaTable(join(root, "$scratch", "work"), "id BIGINT", "SELECT 3");
    const conn = await store.addConnection({
      ...deltaConnection("temp_lake", "delta://delta_local/temp_lake"),
      options: lakeLayoutOption("hive"),
    });

    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([["main", ["orders"]]]);
    await store.deleteConnection(conn.id);
  });

  it("reads Iceberg tables, with and without a version hint, and Hive layout", async () => {
    const root = join(dataRoot, "ice");
    await writeIcebergTable(join(root, "customers"), "SELECT range AS id FROM range(3)");
    await writeIcebergTable(join(root, "sales", "orders"), "SELECT range AS id FROM range(5)");
    rmSync(join(root, "sales", "orders", "metadata", "version-hint.text"));

    const flat = await store.addConnection(deltaConnection("ice_flat", "iceberg://delta_local/ice"));
    const flatCatalog = await introspectFile(flat, { signal: NEVER_ABORTED });
    expect(flatCatalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([["main", ["customers"]]]);
    await store.deleteConnection(flat.id);

    const recursive = await store.addConnection({
      ...deltaConnection("ice_recursive", "iceberg://delta_local/ice"),
      options: lakeLayoutOption("recursive"),
    });
    const recursiveCatalog = await introspectFile(recursive, { signal: NEVER_ABORTED });
    expect(recursiveCatalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name).sort()])).toEqual([
      ["main", ["customers", "sales_orders"]],
    ]);
    await store.deleteConnection(recursive.id);

    const conn = await store.addConnection({
      ...deltaConnection("ice_hive", "iceberg://delta_local/ice"),
      options: lakeLayoutOption("hive"),
    });
    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name)])).toEqual([
      ["main", ["customers"]],
      ["sales", ["orders"]],
    ]);
    const client = new DuckdbFileClient(conn);
    const { rows } = await client.query(
      "SELECT (SELECT count(*) FROM customers) AS c, (SELECT count(*) FROM sales.orders) AS o",
      undefined,
      { signal: AbortSignal.timeout(20_000) },
    );
    expect(rows.map((r) => [Number(r.c), Number(r.o)])).toEqual([[3, 5]]);
    await store.deleteConnection(conn.id);

    expect(await probe("iceberg://delta_local/missing", "ice_missing")).toContain("No Apache Iceberg tables found");
  });

  it("loads folders that clash with existing or reserved schemas", async () => {
    const root = join(dataRoot, "clashing");
    await writeDeltaTable(join(root, "orders"), "id BIGINT", "SELECT 1");
    await writeDeltaTable(join(root, "main.db", "Orders"), "id BIGINT", "SELECT 2");
    await writeDeltaTable(join(root, "sales", "orders"), "id BIGINT", "SELECT 3");
    await writeDeltaTable(join(root, "information_schema", "audit"), "id BIGINT", "SELECT 5");
    const conn = await store.addConnection({
      ...deltaConnection("sales", "delta://delta_local/clashing"),
      options: lakeLayoutOption("hive"),
    });

    const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
    expect(catalog.schemas.map((s) => [s.name, s.tables.map((t) => t.name).sort()])).toEqual([
      ["main", ["audit", "orders"]],
      ["sales", ["orders"]],
    ]);

    const { PATCH } = await import("@/app/api/data/[connection]/[table]/key/route");
    const res = await PATCH(
      new Request("http://x/api/data/sales/orders/key?schema=sales", { method: "PATCH", body: JSON.stringify({ columns: ["id"] }) }),
      { params: Promise.resolve({ connection: "sales", table: "orders" }) },
    );
    expect(res.status).toBe(200);
    await store.deleteConnection(conn.id);
  });

  it("saves a configured key only when its columns identify each row", async () => {
    const root = join(dataRoot, "keyed");
    await writeDeltaTable(
      join(root, "events"),
      "id BIGINT, kind VARCHAR",
      "SELECT * FROM (VALUES (1, 'a'), (1, 'b'), (2, NULL)) t(id, kind)",
    );
    await writeDeltaTable(join(root, "labels"), "id BIGINT", "SELECT * FROM range(3)");
    const conn = await store.addConnection(deltaConnection("keyed_lake", "delta://delta_local/keyed"));
    await store.setTableOverride({
      connectionId: conn.id,
      schema: "main",
      table: "events",
      hidden: false,
      displayColumn: null,
      label: "Events log",
      note: null,
      primaryKey: null,
      searchable: true,
      defaultSort: null,
      defaultSortDir: null,
      tags: [],
    });
    const { PATCH, DELETE } = await import("@/app/api/data/[connection]/[table]/key/route");
    const url = "http://x/api/data/keyed_lake/events/key?schema=main";
    const params = { params: Promise.resolve({ connection: "keyed_lake", table: "events" }) };
    const patch = (columns: string[]) => PATCH(new Request(url, { method: "PATCH", body: JSON.stringify({ columns }) }), params);
    const saved = async () => (await store.listTableOverridesForConnection(conn.id)).find((o) => o.table === "events");

    const repeated = await patch(["id"]);
    expect(repeated.status).toBe(409);
    expect(await repeated.text()).toContain("id has 1 repeated value");
    const empty = await patch(["id", "kind"]);
    expect(empty.status).toBe(409);
    expect(await empty.text()).toContain("empty in 1 row");
    expect((await saved())?.primaryKey).toBeNull();

    const accepted = await PATCH(
      new Request("http://x/api/data/keyed_lake/labels/key?schema=main", { method: "PATCH", body: JSON.stringify({ columns: ["id"] }) }),
      { params: Promise.resolve({ connection: "keyed_lake", table: "labels" }) },
    );
    expect(accepted.status).toBe(200);
    expect((await store.listTableOverridesForConnection(conn.id)).find((o) => o.table === "labels")?.primaryKey).toEqual(["id"]);

    await DELETE(new Request(url, { method: "DELETE" }), { params: Promise.resolve({ connection: "keyed_lake", table: "events" }) });
    expect(await saved()).toMatchObject({ label: "Events log", primaryKey: null });
    await store.deleteConnection(conn.id);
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
    writeFileSync(join(files, "refunds.csv.gz"), gzipSync("id,amount\n1,5\n2,7\n"));
    writeFileSync(
      join(files, "places.geojson"),
      JSON.stringify({
        type: "FeatureCollection",
        features: [{ type: "Feature", properties: { name: "Pune" }, geometry: { type: "Point", coordinates: [73.85, 18.52] } }],
      }),
    );
    const instance = await DuckDBInstance.create(":memory:");
    const session = await instance.connect();
    try {
      await session.run("INSTALL excel; LOAD excel;");
      await session.run(`COPY (SELECT 1 AS id, 'a' AS kind) TO '${join(files, "events", "a.parquet")}' (FORMAT parquet)`);
      await session.run(`COPY (SELECT 2 AS id, 'b' AS kind) TO '${join(files, "events", "b.parquet")}' (FORMAT parquet)`);
      await session.run(
        `COPY (SELECT range AS id, 'n' || range AS name FROM range(3)) TO '${join(files, "book.xlsx")}' (FORMAT xlsx, HEADER true, SHEET 'People')`,
      );
      await session.run(`ATTACH '${join(files, "app.duckdb")}' AS app`);
      await session.run("CREATE TABLE app.main.accounts AS SELECT 7 AS id");
      await session.run("CREATE TABLE app.main.owners (id INTEGER PRIMARY KEY, email TEXT UNIQUE)");
      await session.run("CREATE TABLE app.main.pets (id INTEGER PRIMARY KEY, owner_id INTEGER REFERENCES app.main.owners (id))");
      await session.run("DETACH app");
      await session.run("INSTALL sqlite; LOAD sqlite;");
      await session.run(`ATTACH '${join(files, "legacy.sqlite")}' AS legacy (TYPE sqlite)`);
      await session.run("CREATE TABLE legacy.people AS SELECT 3 AS id, 'Ann' AS name");
      await session.run("DETACH legacy");
    } finally {
      session.disconnectSync();
      instance.closeSync();
    }
    await writeSqlite(join(files, "keyed.sqlite"), "CREATE TABLE tags (a TEXT, b TEXT, PRIMARY KEY (a, b))");
    await storages.addStorage({ name: "files_local", provider: "local", location: fileLocation(files) });
  });

  async function writeSqlite(path: string, ddl: string): Promise<void> {
    const instance = await DuckDBInstance.create(":memory:");
    const session = await instance.connect();
    try {
      await session.run("LOAD sqlite;");
      await session.run(`ATTACH '${path}' AS keyed (TYPE sqlite)`);
      await session.run(ddl.replace("CREATE TABLE ", "CREATE TABLE keyed."));
      await session.run("DETACH keyed");
    } finally {
      session.disconnectSync();
      instance.closeSync();
    }
  }

  async function catalogOf(host: string): Promise<Map<string, TableInfo>> {
    const parsed = parseConnectionUri(host)!;
    const conn = await store.addConnection({
      ...deltaConnection(`c_${Math.random().toString(36).slice(2, 8)}`, parsed.host),
      database: parsed.database,
      options: parsed.options,
    });
    try {
      const catalog = await introspectFile(conn, { signal: NEVER_ABORTED });
      return new Map(catalog.schemas[0]!.tables.map((t) => [t.name, t]));
    } finally {
      await store.deleteConnection(conn.id);
    }
  }

  it("reads primary, unique and foreign keys from database files", async () => {
    const app = await catalogOf("duckdb://files_local/app.duckdb");
    expect(app.get("owners")!.primaryKey).toEqual(["id"]);
    expect(app.get("owners")!.uniqueConstraints).toEqual([["email"]]);
    expect(app.get("pets")!.foreignKeys).toEqual([
      expect.objectContaining({ columns: ["owner_id"], referencedTable: "owners", referencedColumns: ["id"] }),
    ]);
    expect(app.get("accounts")!.primaryKey).toEqual([]);

    const keyed = await catalogOf("duckdb://files_local/keyed.sqlite");
    expect(keyed.get("tags")!.primaryKey).toEqual(["a", "b"]);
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

  it("accepts a * pattern that matches no files yet", async () => {
    expect(await probe("duckdb://files_local/later/**/*.parquet", "*.parquet")).toBeNull();
  });

  it("copies each sheet of an Excel workbook into a table", async () => {
    const rows = await rowsOf("duckdb://files_local/book.xlsx", 'SELECT count(*) AS n FROM "People"');
    expect(Number(rows[0]!.n)).toBe(3);
  });

  it("opens a .duckdb file read-only", async () => {
    const rows = await rowsOf("duckdb://files_local/app.duckdb", "SELECT id FROM accounts");
    expect(rows.map((r) => Number(r.id))).toEqual([7]);
  });

  it("reads a gzipped CSV in place and names the table without the extensions", async () => {
    const rows = await rowsOf("duckdb://files_local/refunds.csv.gz", "SELECT sum(amount) AS total FROM refunds");
    expect(Number(rows[0]!.total)).toBe(12);
  });

  it("opens a SQLite database read-only", async () => {
    const rows = await rowsOf("duckdb://files_local/legacy.sqlite", "SELECT name FROM people");
    expect(rows).toEqual([{ name: "Ann" }]);
  });

  it("reads GeoJSON with the geometry as text", async () => {
    const rows = await rowsOf("duckdb://files_local/places.geojson", "SELECT name, geom FROM places");
    expect(rows).toEqual([{ name: "Pune", geom: "POINT (73.85 18.52)" }]);
  });

  it("refuses unsupported files and patterns over copied formats", async () => {
    const { assertStorageConnection } = await import("@/app/api/database/duckdb/storage/tables");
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
    await storages.addStorage({ name: "copied_local", provider: "local", location: fileLocation(dir) });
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
