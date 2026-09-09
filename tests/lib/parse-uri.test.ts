import { describe, it, expect } from "vitest";
import { parseConnectionUri } from "@/lib/parse-uri";

describe("parseConnectionUri", () => {
  it("parses a postgres URI", () => {
    expect(parseConnectionUri("postgresql://u:p@myhost:5432/mydb?sslmode=require")).toEqual({
      engine: "postgres",
      host: "myhost",
      port: 5432,
      database: "mydb",
      user: "u",
      password: "p",
      ssl: true,
      options: null,
      name: "mydb",
    });
  });

  it("parses a mysql URI without an explicit port, falling back to the default", () => {
    const result = parseConnectionUri("mysql://root:secret@dbhost/appdb");
    expect(result?.engine).toBe("mysql");
    expect(result?.port).toBe(3306);
    expect(result?.ssl).toBe(false);
  });

  it("parses a single-host mongo URI, preserving extra options", () => {
    const result = parseConnectionUri("mongodb://u:p@host1:27017/mydb?authSource=admin&directConnection=true");
    expect(result).toMatchObject({
      engine: "mongo",
      host: "host1:27017",
      port: 27017,
      database: "mydb",
      user: "u",
      password: "p",
      ssl: false,
    });
    expect(result?.options).toBe("authSource=admin&directConnection=true");
  });

  it("parses a comma-separated replica-set mongo URI (invalid WHATWG URL syntax)", () => {
    const result = parseConnectionUri("mongodb://u:p@h1:27017,h2:27018,h3/mydb?replicaSet=rs0");
    expect(result?.host).toBe("h1:27017,h2:27018,h3");
    expect(result?.port).toBe(27017);
    expect(result?.database).toBe("mydb");
    expect(result?.options).toBe("replicaSet=rs0");
  });

  it("forces ssl for mongodb+srv regardless of query params", () => {
    const result = parseConnectionUri("mongodb+srv://u:p@cluster0.example.mongodb.net/mydb");
    expect(result?.engine).toBe("mongo");
    expect(result?.ssl).toBe(true);
  });

  it("returns null for garbage input", () => {
    expect(parseConnectionUri("not a uri")).toBeNull();
    expect(parseConnectionUri("")).toBeNull();
  });
});
