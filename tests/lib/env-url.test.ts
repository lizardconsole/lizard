import { describe, it, expect, afterEach } from "vitest";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { env } from "@/config/env";

const NAME = "LIZARD_TEST_ENV_URL";

afterEach(() => {
  delete process.env[NAME];
});

describe("env.url", () => {
  it("returns the same URL object for the same variable and value", () => {
    process.env[NAME] = "http://localhost:9494?token=abcd";
    expect(env.url(NAME)).toBe(env.url(NAME));
    expect(env.url(NAME, "memory://")).toBe(env.url(NAME));
  });

  it("parses again when the value changes", () => {
    process.env[NAME] = "http://localhost:1";
    const first = env.url(NAME);
    process.env[NAME] = "http://localhost:2";
    expect(env.url(NAME)).not.toBe(first);
    expect(env.url(NAME)?.port).toBe("2");
  });

  it("resolves relative file:// paths against the working directory", () => {
    process.env[NAME] = "file://./data";
    expect(env.url(NAME)?.pathname).toBe(pathToFileURL(path.join(process.cwd(), "data")).pathname);
    process.env[NAME] = "file://../shared/data";
    expect(env.url(NAME)?.pathname).toBe(pathToFileURL(path.resolve(process.cwd(), "../shared/data")).pathname);
    process.env[NAME] = "file://data/nested";
    expect(env.url(NAME)?.pathname).toBe(pathToFileURL(path.join(process.cwd(), "data/nested")).pathname);
  });

  it("resolves relative sqlite:// paths the same way, keeping the scheme", () => {
    process.env[NAME] = "sqlite://./data/lizard.sqlite";
    const metadata = env.url(NAME);
    expect(metadata?.protocol).toBe("sqlite:");
    expect(metadata?.host).toBe("");
    expect(metadata?.pathname).toBe(pathToFileURL(path.join(process.cwd(), "data/lizard.sqlite")).pathname);
    process.env[NAME] = "sqlite:///var/lib/lizard/lizard.sqlite";
    expect(env.url(NAME)?.href).toBe("sqlite:///var/lib/lizard/lizard.sqlite");
  });

  it("accepts spaces and percent-encoded # ? % in folder names", () => {
    const cases: [string, string][] = [
      ["sqlite://../cache dir/cache.sqlite", path.resolve(process.cwd(), "../cache dir/cache.sqlite")],
      ["sqlite:///data/team%231/x.sqlite", "/data/team#1/x.sqlite"],
      ["sqlite:///data/what%3F/x.sqlite", "/data/what?/x.sqlite"],
      ["file:///data/100%25 done", "/data/100% done"],
      ["file://./my%23data", path.join(process.cwd(), "my#data")],
    ];
    for (const [raw, expected] of cases) {
      process.env[NAME] = raw;
      expect(decodeURIComponent(env.url(NAME)?.pathname ?? "")).toBe(expected);
    }
  });

  it("rejects a raw # ? or % in a path instead of silently using a different folder", () => {
    for (const raw of ["sqlite:///data/team#1/x.sqlite", "file:///data/team#1", "sqlite:///data/what?/x.sqlite", "file://./data?x=1"]) {
      process.env[NAME] = raw;
      expect(() => env.url(NAME)).toThrow(`${NAME} has "?" or "#" in its path — percent-encode them as %3F and %23`);
    }
    process.env[NAME] = "sqlite:///data/100%/x.sqlite";
    expect(() => env.url(NAME)).toThrow(/write a literal % as %25/);
    expect(() => env.url(NAME)).not.toThrow(/100%/);
  });

  it("accepts percent-encoded credentials and rejects a raw % in them without echoing the secret", () => {
    process.env[NAME] = "http://user:p%40ss%25word@localhost:9494";
    expect(decodeURIComponent(env.url(NAME)!.password)).toBe("p@ss%word");
    process.env[NAME] = "http://user:50%off-secret@localhost:9494";
    expect(() => env.url(NAME)).toThrow(/username or password that isn't a valid escape/);
    expect(() => env.url(NAME)).not.toThrow(/off-secret/);
  });

  it("leaves query strings on network URLs alone", () => {
    process.env[NAME] = "http://localhost:9494?token=abcd";
    expect(env.url(NAME)?.searchParams.get("token")).toBe("abcd");
  });

  it("does not touch hosts of network schemes", () => {
    process.env[NAME] = "postgres://user:pw@db.internal:5432/lizard?schema=app";
    expect(env.url(NAME)?.host).toBe("db.internal:5432");
    process.env[NAME] = "redis://cache.internal:6379/0";
    expect(env.url(NAME)?.host).toBe("cache.internal:6379");
  });

  it("leaves absolute file:// paths and other schemes alone", () => {
    process.env[NAME] = "file:///var/lib/lizard";
    expect(env.url(NAME)?.href).toBe("file:///var/lib/lizard");
    process.env[NAME] = "memory://duckdb";
    expect(env.url(NAME)?.href).toBe("memory://duckdb");
  });

  it("uses the fallback when unset, and returns undefined without one", () => {
    expect(env.url(NAME)).toBeUndefined();
    expect(env.url(NAME, "file://./data").pathname).toBe(pathToFileURL(path.join(process.cwd(), "data")).pathname);
  });

  it("names the variable but never echoes the value when invalid", () => {
    process.env[NAME] = "not a url secret-token";
    expect(() => env.url(NAME)).toThrow(`${NAME} is not a valid URL`);
    expect(() => env.url(NAME)).not.toThrow(/secret-token/);
  });
});
