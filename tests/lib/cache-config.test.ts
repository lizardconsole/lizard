import path from "node:path";
import { describe, it, expect, afterEach } from "vitest";
import { env } from "@/config/env";
import { parseCacheUrl } from "@/lib/cache/config";

const NAME = "LIZARD_TEST_CACHE_URL";

function fromEnv(value: string): URL {
  process.env[NAME] = value;
  return env.url(NAME)!;
}

afterEach(() => {
  delete process.env[NAME];
});

describe("parseCacheUrl", () => {
  it("parses an absolute sqlite:// file path", () => {
    expect(parseCacheUrl(fromEnv("sqlite:///tmp/lizard/cache.sqlite"))).toEqual({ kind: "sqlite", uri: "/tmp/lizard/cache.sqlite" });
  });

  it("uses the path env.url resolved for a relative sqlite:// url", () => {
    expect(parseCacheUrl(fromEnv("sqlite://./data/cache.sqlite"))).toEqual({
      kind: "sqlite",
      uri: path.resolve(process.cwd(), "./data/cache.sqlite"),
    });
  });

  it("decodes paths with spaces", () => {
    expect(parseCacheUrl(fromEnv("sqlite:///tmp/my cache/cache.sqlite"))).toEqual({ kind: "sqlite", uri: "/tmp/my cache/cache.sqlite" });
  });

  it("rejects an empty sqlite:// path and file:// urls", () => {
    expect(() => parseCacheUrl(fromEnv("sqlite://"))).toThrow(/path is empty/);
    expect(() => parseCacheUrl(fromEnv("file:///tmp/cache.sqlite"))).toThrow(/sqlite:\/\//);
  });

  it("keeps redis and rediss urls as-is", () => {
    expect(parseCacheUrl(fromEnv("redis://default@host.com/3"))).toEqual({ kind: "redis", uri: "redis://default@host.com/3" });
    expect(parseCacheUrl(fromEnv("rediss://user:pass@host.com:6380/0"))).toEqual({
      kind: "redis",
      uri: "rediss://user:pass@host.com:6380/0",
    });
  });

  it("rejects unknown schemes", () => {
    expect(() => parseCacheUrl(fromEnv("memcached://host"))).toThrow(/sqlite:\/\/, redis:\/\/ or rediss:\/\//);
  });
});
