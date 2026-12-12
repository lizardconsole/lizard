import { createServer, type IncomingHttpHeaders, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { DataStorage } from "@/lib/types";
import { openFileRange, openStorageRange, StorageFileNotFoundError } from "@/lib/data-storage/range-reader";
import { NEVER_ABORTED } from "@/lib/timeout";
import { workbookSheets } from "@/app/api/database/duckdb/workbook";

const OBJECT = Buffer.from("0123456789abcdefghij");
const opts = { signal: NEVER_ABORTED };

let server: Server;
let endpoint: string;
let dir: string;
const seen: IncomingHttpHeaders[] = [];

function storage(secret: DataStorage["secret"]): DataStorage {
  return {
    id: "s3-test",
    name: "s3_test",
    label: null,
    provider: "s3",
    location: "s3://bucket/",
    options: { endpoint, urlStyle: "path", region: "us-east-1" },
    secret,
    createdAt: "",
  };
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "lizard-range-"));
  server = createServer((req, res) => {
    seen.push(req.headers);
    if (new URL(req.url ?? "/", "http://localhost").pathname !== "/bucket/data.bin") {
      res.writeHead(404, { "Content-Type": "application/xml" });
      res.end(req.method === "HEAD" ? undefined : "<Error><Code>NoSuchKey</Code></Error>");
      return;
    }
    const headers = { "Last-Modified": new Date(0).toUTCString(), ETag: '"v1"', "Accept-Ranges": "bytes" };
    if (req.method === "HEAD") {
      res.writeHead(200, { ...headers, "Content-Length": OBJECT.length });
      res.end();
      return;
    }
    const [start, end] = (req.headers.range ?? "bytes=0-").replace("bytes=", "").split("-").map(Number);
    const part = OBJECT.subarray(start, (end ?? OBJECT.length - 1) + 1);
    res.writeHead(206, { ...headers, "Content-Length": part.length });
    res.end(part);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  endpoint = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise((resolve) => server.close(resolve));
  await rm(dir, { recursive: true, force: true });
});

describe("storage range reads", () => {
  it("reads byte ranges from S3 without signing when the storage has no keys", async () => {
    seen.length = 0;
    await using reader = await openStorageRange(storage({}), "s3://bucket/data.bin", opts);
    expect(reader.size).toBe(OBJECT.length);
    expect(Buffer.from(await reader.read(5, 4)).toString()).toBe("5678");
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((h) => h.authorization === undefined)).toBe(true);
  });

  it("signs requests when the storage has keys", async () => {
    seen.length = 0;
    await using reader = await openStorageRange(storage({ keyId: "AKIA", secret: "shh" }), "s3://bucket/data.bin", opts);
    expect(reader.version).toContain('"v1"');
    expect(Buffer.from(await reader.read(0, 3)).toString()).toBe("012");
    expect(seen.every((h) => String(h.authorization).startsWith("AWS4-HMAC-SHA256"))).toBe(true);
  });

  it("reports missing files the same way for S3 and local folders", async () => {
    await expect(openStorageRange(storage({}), "s3://bucket/missing.xlsx", opts)).rejects.toBeInstanceOf(StorageFileNotFoundError);
    const local: DataStorage = { ...storage({}), provider: "local", location: `${dir}/` };
    await expect(openStorageRange(local, path.join(dir, "missing.xlsx"), opts)).rejects.toBeInstanceOf(StorageFileNotFoundError);
  });

  it("refuses an empty file as a workbook without reading out of range", async () => {
    const file = path.join(dir, "empty.xlsx");
    await writeFile(file, "");
    await using reader = await openFileRange(file);
    await expect(workbookSheets(reader)).rejects.toThrow("Not a valid .xlsx workbook");
  });
});
