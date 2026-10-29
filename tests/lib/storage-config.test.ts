import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, expect, afterEach } from "vitest";
import { env } from "@/config/env";
import { isStorageConfigured, parseStorageUrl, readStorageConfig } from "@/lib/storage/config";

const NAME = "LIZARD_TEST_STORAGE_URL";

function fromEnv(value: string): URL {
  process.env[NAME] = value;
  return env.url(NAME)!;
}

afterEach(() => {
  delete process.env[NAME];
  delete process.env.LIZARD_STORAGE_URL;
});

describe("parseStorageUrl", () => {
  it("parses an absolute file:// root", () => {
    expect(parseStorageUrl(fromEnv("file:///Users/adil"))).toEqual({ kind: "file", root: "file:///Users/adil/" });
  });

  it("uses the root env.url resolved for a relative file:// url", () => {
    const expected = `${pathToFileURL(path.resolve(process.cwd(), "./data")).href}/`;
    expect(parseStorageUrl(fromEnv("file://./data"))).toEqual({ kind: "file", root: expected });
  });

  it("rejects an empty file:// location", () => {
    expect(() => parseStorageUrl(fromEnv("file://"))).toThrow(/location is empty/);
  });

  it("parses s3:// credentials, domain, bucket and query options", () => {
    expect(
      parseStorageUrl(
        fromEnv("s3://AKIA%2Fkey:se%2Bcret@minio.local:9000/lizard-files?region=eu-west-1&use_ssl=false&url_style=vhost&prefix=uploads"),
      ),
    ).toEqual({
      kind: "s3",
      accessKeyId: "AKIA/key",
      secretAccessKey: "se+cret",
      endpoint: "http://minio.local:9000",
      bucket: "lizard-files",
      prefix: "uploads",
      region: "eu-west-1",
      forcePathStyle: false,
    });
  });

  it("defaults s3:// to https, us-east-1 and path-style urls", () => {
    expect(parseStorageUrl(fromEnv("s3://key:secret@s3.amazonaws.com/bucket"))).toMatchObject({
      endpoint: "https://s3.amazonaws.com",
      region: "us-east-1",
      forcePathStyle: true,
      prefix: undefined,
    });
  });

  it("rejects s3:// urls without credentials or bucket", () => {
    expect(() => parseStorageUrl(fromEnv("s3://s3.amazonaws.com/bucket"))).toThrow(/key/);
    expect(() => parseStorageUrl(fromEnv("s3://key:secret@s3.amazonaws.com"))).toThrow(/bucket/);
  });

  it("rejects unknown schemes", () => {
    expect(() => parseStorageUrl(fromEnv("gs://bucket"))).toThrow(/file:\/\/ or s3:\/\//);
  });
});

describe("readStorageConfig", () => {
  it("reads LIZARD_STORAGE_URL through env.url", () => {
    expect(isStorageConfigured()).toBe(false);
    process.env.LIZARD_STORAGE_URL = "file://./data";
    expect(isStorageConfigured()).toBe(true);
    expect(readStorageConfig()).toEqual({ kind: "file", root: `${pathToFileURL(path.resolve(process.cwd(), "./data")).href}/` });
  });
});
