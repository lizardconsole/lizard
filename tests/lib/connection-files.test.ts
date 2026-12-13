import { describe, expect, it } from "vitest";
import { formatFileOptions, hasHeaderRow, parseFileOptions, supportsSchemas } from "@/lib/connection-files";
import { singleSchemaName } from "@/lib/types";

describe("singleSchemaName", () => {
  it("is main for file connections, whatever the file was called", () => {
    expect(singleSchemaName({ engine: "duckdb", database: "51f05583-4950-4b4b-9693-83f3bff95e37.xlsx" })).toBe("main");
  });

  it("is the database name for mysql and mongo", () => {
    expect(singleSchemaName({ engine: "mysql", database: "shop" })).toBe("shop");
    expect(singleSchemaName({ engine: "mongo", database: "events" })).toBe("events");
  });
});

describe("file connection options", () => {
  it("round-trips the file name and header row", () => {
    const options = formatFileOptions({ filename: "Expense Report.xlsx", headerRow: 3 });
    expect(parseFileOptions(options)).toEqual({ filename: "Expense Report.xlsx", headerRow: 3, hiveLayout: false });
  });

  it("defaults to the first row when nothing is set", () => {
    expect(parseFileOptions(null)).toEqual({ filename: null, headerRow: 1, hiveLayout: false });
    expect(parseFileOptions("Expense Report.xlsx")).toEqual({ filename: null, headerRow: 1, hiveLayout: false });
  });

  it("reads the Hive layout option", () => {
    expect(parseFileOptions("layout=hive").hiveLayout).toBe(true);
    expect(parseFileOptions("layout=flat").hiveLayout).toBe(false);
  });

  it("gives schemas only to Postgres and Hive-layout Delta connections", () => {
    expect(supportsSchemas({ engine: "postgres", host: "db", options: null })).toBe(true);
    expect(supportsSchemas({ engine: "mysql", host: "db", options: null })).toBe(false);
    expect(supportsSchemas({ engine: "duckdb", host: "delta://lake/", options: "layout=hive" })).toBe(true);
    expect(supportsSchemas({ engine: "duckdb", host: "delta://lake/", options: null })).toBe(false);
    expect(supportsSchemas({ engine: "duckdb", host: "iceberg://lake/", options: "layout=hive" })).toBe(true);
    expect(supportsSchemas({ engine: "duckdb", host: "duckdb://files/app.duckdb", options: "layout=hive" })).toBe(false);
  });

  it("reads the older true/false header setting", () => {
    expect(parseFileOptions("header=false").headerRow).toBe(0);
    expect(parseFileOptions("header=true").headerRow).toBe(1);
    expect(parseFileOptions("header=-2").headerRow).toBe(1);
  });

  it("offers the header option only for formats that have a header row", () => {
    expect(hasHeaderRow("xlsx/a.xlsx")).toBe(true);
    expect(hasHeaderRow("csv/a.csv")).toBe(true);
    expect(hasHeaderRow("tsv/a.tsv")).toBe(true);
    expect(hasHeaderRow("parquet/a.parquet")).toBe(false);
    expect(hasHeaderRow("json/a.json")).toBe(false);
  });
});
