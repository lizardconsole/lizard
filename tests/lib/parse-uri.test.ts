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

  it("parses a Delta Lake URI as a read-only storage connection named after its last folder", () => {
    expect(parseConnectionUri("delta://local/sales/orders")).toEqual({
      engine: "duckdb",
      host: "delta://local/sales/orders",
      port: 0,
      database: "orders",
      user: "",
      password: "",
      ssl: false,
      options: null,
      name: "orders",
    });
    expect(parseConnectionUri("delta://Company_Lake")?.database).toBe("Company_Lake");
    expect(parseConnectionUri("delta:///sales")).toBeNull();
  });

  it("parses a duckdb:// storage file, naming it after the file and keeping reader options", () => {
    expect(parseConnectionUri("duckdb://local/exports/Orders%202026.csv?header=false")).toMatchObject({
      engine: "duckdb",
      host: "duckdb://local/exports/Orders%202026.csv",
      database: "Orders 2026.csv",
      name: "orders_2026",
      options: "header=false",
    });
    expect(parseConnectionUri("duckdb://local/events/*.parquet")).toMatchObject({ database: "events", name: "events" });
    expect(parseConnectionUri("duckdb://local/app.duckdb")).toMatchObject({ database: "app.duckdb", name: "app" });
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

  it("parses a multi-host mongo URI with dotted hostnames and an authSource matching the db", () => {
    const result = parseConnectionUri(
      "mongodb://svcUser:s3cr3t@dbhost1.example.internal:27017,dbhost2.example.internal:27017/appdb?authSource=appdb",
    );
    expect(result).toMatchObject({
      engine: "mongo",
      host: "dbhost1.example.internal:27017,dbhost2.example.internal:27017",
      port: 27017,
      database: "appdb",
      user: "svcUser",
      password: "s3cr3t",
    });
    expect(result?.options).toBe("authSource=appdb");
  });

  it("unwraps a URI copied from a .env file with surrounding quotes", () => {
    const result = parseConnectionUri('MONGO_URI="mongodb://u:p@host1:27017/mydb?authSource=admin"');
    expect(result).toMatchObject({ engine: "mongo", host: "host1:27017", database: "mydb" });
  });

  it("unwraps a URI copied from a docker-compose env line with a trailing semicolon", () => {
    const result = parseConnectionUri("- MONGO_URI=mongodb://u:p@host1:27017/mydb;");
    expect(result).toMatchObject({ engine: "mongo", host: "host1:27017", database: "mydb" });
  });

  it("parses a mongo URI with no credentials and an all-digit database name", () => {
    const result = parseConnectionUri("mongodb://localhost/21343");
    expect(result).toMatchObject({
      engine: "mongo",
      host: "localhost",
      port: 27017,
      database: "21343",
      user: "",
      password: "",
      ssl: false,
      options: null,
    });
  });
});
