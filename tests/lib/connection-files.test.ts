import { describe, expect, it } from "vitest";
import { formatFileOptions, hasHeaderRow, parseFileOptions } from "@/lib/connection-files";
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
  it("round-trips the file name and header flag", () => {
    const options = formatFileOptions({ filename: "Expense Report.xlsx", header: false });
    expect(parseFileOptions(options)).toEqual({ filename: "Expense Report.xlsx", header: false });
  });

  it("defaults to a header row when nothing is set", () => {
    expect(parseFileOptions(null)).toEqual({ filename: null, header: true });
    expect(parseFileOptions("Expense Report.xlsx")).toEqual({ filename: null, header: true });
  });

  it("offers the header option only for formats that have a header row", () => {
    expect(hasHeaderRow("xlsx/a.xlsx")).toBe(true);
    expect(hasHeaderRow("csv/a.csv")).toBe(true);
    expect(hasHeaderRow("tsv/a.tsv")).toBe(true);
    expect(hasHeaderRow("parquet/a.parquet")).toBe(false);
    expect(hasHeaderRow("json/a.json")).toBe(false);
  });
});
