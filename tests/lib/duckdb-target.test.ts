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

  it("maps http:// to a plain-HTTP quack server and https:// to TLS, reading the token from the password", () => {
    expect(parse("http://:abcd1234@localhost:9494")).toEqual({
      kind: "server",
      uri: "quack:localhost:9494",
      token: "abcd1234",
      ssl: false,
    });
    expect(parse("https://default:abcd1234@duck.internal:9494")).toMatchObject({
      uri: "quack:duck.internal:9494",
      token: "abcd1234",
      ssl: true,
    });
  });

  it("decodes a percent-encoded token", () => {
    expect(parse("http://:ab%40cd%3A12@localhost:9494")).toMatchObject({ token: "ab@cd:12" });
  });

  it("rejects incomplete server URLs without echoing the token", () => {
    expect(() => parse("http://:abcd1234@localhost")).toThrow(/needs a port/);
    expect(() => parse("http://localhost:9494")).toThrow(/needs a token/);
    expect(() => parse("http://:abc@localhost:9494")).toThrow(/at least 4/);
    expect(() => parse("http://:abcd1234@localhost:9494/db")).toThrow(/must not have a path/);
    expect(() => parse("http://localhost:9494?token=abcd1234")).toThrow(/unknown parameter: token/);
    expect(() => parse("http://:secret-value@localhost:9494?x=1")).toThrow(/:\*\*\*@/);
    expect(() => parse("http://:secret-value@localhost:9494?x=1")).not.toThrow(/secret-value/);
  });

  it("rejects unsupported schemes", () => {
    expect(() => parse("quack://localhost:9494")).toThrow(/must use memory/);
    expect(() => parse("postgres://localhost:5432")).toThrow(/must use memory/);
  });
});

describe("redactDuckDBUrl", () => {
  it("hides the token", () => {
    expect(redactDuckDBUrl(new URL("http://:EDCB8F8A@localhost:9494"))).toBe("http://:***@localhost:9494/");
    expect(redactDuckDBUrl(new URL("https://default:t0ken@duck.internal:9494"))).toBe("https://default:***@duck.internal:9494/");
    expect(redactDuckDBUrl(new URL("memory://"))).toBe("memory://");
  });
});
