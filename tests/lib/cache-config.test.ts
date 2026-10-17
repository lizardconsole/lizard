import path from "node:path";
import { describe, it, expect } from "vitest";
import { parseCacheUrl } from "@/lib/cache/config";

describe("parseCacheUrl", () => {
  it("parses an absolute file:// cache root", () => {
    expect(parseCacheUrl("file:///tmp")).toEqual({ kind: "file", root: "/tmp" });
  });

  it("resolves a relative file:// cache root against the working directory", () => {
    expect(parseCacheUrl("file://./cache")).toEqual({ kind: "file", root: path.resolve(process.cwd(), "./cache") });
  });

  it("keeps redis and rediss urls as-is", () => {
    expect(parseCacheUrl("redis://default@host.com/3")).toEqual({ kind: "redis", url: "redis://default@host.com/3" });
    expect(parseCacheUrl("rediss://user:pass@host.com:6380/0")).toEqual({ kind: "redis", url: "rediss://user:pass@host.com:6380/0" });
  });

  it("rejects unknown schemes", () => {
    expect(() => parseCacheUrl("memcached://host")).toThrow(/file:\/\/, redis:\/\/ or rediss:\/\//);
  });
});
