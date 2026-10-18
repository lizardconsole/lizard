import path from "node:path";
import { describe, it, expect } from "vitest";
import { parseCacheUrl } from "@/lib/cache/config";

describe("parseCacheUrl", () => {
  it("parses an absolute sqlite:// file path", () => {
    expect(parseCacheUrl("sqlite:///tmp/lizard/cache.sqlite")).toEqual({ kind: "sqlite", root: "/tmp/lizard/cache.sqlite" });
  });

  it("resolves a relative sqlite:// file path against the working directory", () => {
    expect(parseCacheUrl("sqlite://./data/cache.sqlite")).toEqual({
      kind: "sqlite",
      root: path.resolve(process.cwd(), "./data/cache.sqlite"),
    });
  });

  it("rejects file:// urls", () => {
    expect(() => parseCacheUrl("file:///tmp/cache.sqlite")).toThrow(/sqlite:\/\//);
  });

  it("keeps redis and rediss urls as-is", () => {
    expect(parseCacheUrl("redis://default@host.com/3")).toEqual({ kind: "redis", url: "redis://default@host.com/3" });
    expect(parseCacheUrl("rediss://user:pass@host.com:6380/0")).toEqual({ kind: "redis", url: "rediss://user:pass@host.com:6380/0" });
  });

  it("rejects unknown schemes", () => {
    expect(() => parseCacheUrl("memcached://host")).toThrow(/sqlite:\/\/, redis:\/\/ or rediss:\/\//);
  });
});
