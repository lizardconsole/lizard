import { describe, it, expect } from "vitest";
import { parseDuckDBTarget, redactDuckDBUrl } from "@/lib/federation/duckdb-target";

function parse(raw: string) {
  return parseDuckDBTarget(new URL(raw));
}

describe("parseDuckDBTarget", () => {
  it("defaults memory:// to in-process memory, with or without a name", () => {
    expect(parse("memory://")).toEqual({ kind: "memory" });
    expect(parse("memory://duckdb")).toEqual({ kind: "memory" });
  });

  it("maps file:///dir to a spill directory", () => {
    expect(parse("file:///var/lib/lizard/duckdb")).toEqual({ kind: "file", directory: "/var/lib/lizard/duckdb" });
    expect(() => parse("file:///")).toThrow(/needs a directory/);
  });

  it("maps http:// to a plain-HTTP quack server and https:// to TLS", () => {
    expect(parse("http://localhost:9494?token=abcd1234")).toEqual({
      kind: "server",
      uri: "quack:localhost:9494",
      token: "abcd1234",
      ssl: false,
    });
    expect(parse("https://duck.internal:9494?token=abcd1234")).toMatchObject({ uri: "quack:duck.internal:9494", ssl: true });
  });

  it("rejects incomplete server URLs without echoing the token", () => {
    expect(() => parse("http://localhost?token=abcd1234")).toThrow(/needs a port/);
    expect(() => parse("http://localhost:9494")).toThrow(/needs \?token=/);
    expect(() => parse("http://localhost:9494?token=abc")).toThrow(/at least 4/);
    expect(() => parse("http://localhost:9494/db?token=abcd1234")).toThrow(/must not have a path/);
    expect(() => parse("http://localhost:9494?token=abcd1234&ssl=0")).toThrow(/unknown parameter: ssl/);
    expect(() => parse("http://localhost:9494?token=secret-value&x=1")).toThrow(/token=\*\*\*/);
    expect(() => parse("http://localhost:9494?token=secret-value&x=1")).not.toThrow(/secret-value/);
  });

  it("rejects unsupported schemes", () => {
    expect(() => parse("quack://localhost:9494")).toThrow(/must use memory/);
    expect(() => parse("postgres://localhost:5432")).toThrow(/must use memory/);
  });
});

describe("redactDuckDBUrl", () => {
  it("hides the token and any password", () => {
    expect(redactDuckDBUrl(new URL("http://localhost:9494?token=EDCB8F8A"))).toBe("http://localhost:9494/?token=***");
    expect(redactDuckDBUrl(new URL("https://user:pw@duck.internal:9494?token=t0ken"))).toBe(
      "https://user:***@duck.internal:9494/?token=***",
    );
    expect(redactDuckDBUrl(new URL("memory://"))).toBe("memory://");
  });
});
