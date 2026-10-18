import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, it, expect } from "vitest";
import { parseStorageUrl } from "@/lib/storage/config";

describe("parseStorageUrl", () => {
  it("parses an absolute file:// root", () => {
    expect(parseStorageUrl("file:///Users/adil")).toEqual({ kind: "file", root: "file:///Users/adil/" });
  });

  it("resolves a relative file:// root against the working directory", () => {
    const expected = `${pathToFileURL(path.resolve(process.cwd(), "./data")).href}/`;
    expect(parseStorageUrl("file://./data")).toEqual({ kind: "file", root: expected });
  });

  it("parses s3:// credentials, domain, bucket and query options", () => {
    expect(
      parseStorageUrl(
        "s3://AKIA%2Fkey:se%2Bcret@minio.local:9000/lizard-files?region=eu-west-1&use_ssl=false&url_style=vhost&prefix=uploads",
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
    expect(parseStorageUrl("s3://key:secret@s3.amazonaws.com/bucket")).toMatchObject({
      endpoint: "https://s3.amazonaws.com",
      region: "us-east-1",
      forcePathStyle: true,
      prefix: undefined,
    });
  });

  it("rejects s3:// urls without credentials or bucket", () => {
    expect(() => parseStorageUrl("s3://s3.amazonaws.com/bucket")).toThrow(/key/);
    expect(() => parseStorageUrl("s3://key:secret@s3.amazonaws.com")).toThrow(/bucket/);
  });

  it("rejects unknown schemes", () => {
    expect(() => parseStorageUrl("gs://bucket")).toThrow(/file:\/\/ or s3:\/\//);
  });
});
