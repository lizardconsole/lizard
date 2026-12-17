import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { DuckDBInstance } from "@duckdb/node-api";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { FileRangeReader, type RangeReader } from "@/app/api/database/duckdb/file/range-reader";
import { workbookSheets } from "@/app/api/database/duckdb/file/workbook";

const ZIP64_WORKBOOK =
  "UEsDBC0AAAAIAEl3jF22EMly//////////8PADAAeGwvd29ya2Jvb2sueG1sVVQJAAOyEx1rshMda3V4CwABBPUBAAAEAAAAAAEAEAB1AAAAAAAAAE0AAAAAAAAAsynPL8pOys/PtrMpzkhNLSmG0gp5ibmptkr+RSmpRcUKaom5BdYKzvlKCmBJzxRbJUMlfTubCitkxcGpyfl5KUhqjEBq9GHm6sOtAgBQSwECHgMtAAAACABJd4xdthDJck0AAAD/////DwAkAAAAAAABAAAApIEAAAAAeGwvd29ya2Jvb2sueG1sVVQFAAOyEx1rdXgLAAEE9QEAAAQAAAAAAQAIAHUAAAAAAAAAUEsGBiwAAAAAAAAAHgMtAAAAAAAAAAAAAQAAAAAAAAABAAAAAAAAAGEAAAAAAAAAqgAAAAAAAABQSwYHAAAAAAsBAAAAAAAAAQAAAFBLBQYAAAAAAQABAGEAAAD/////AAA=";

let dir: string;

function countingReader(inner: RangeReader, reads: number[]): RangeReader {
  return {
    size: inner.size,
    async read(offset, length) {
      reads.push(length);
      return inner.read(offset, length);
    },
    [Symbol.asyncDispose]: () => inner[Symbol.asyncDispose](),
  };
}

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), "lizard-workbook-"));
});

afterAll(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe("workbook sheets", () => {
  it("lists sheets by reading only the zip directory and workbook.xml", async () => {
    const file = path.join(dir, "big.xlsx");
    const instance = await DuckDBInstance.create(":memory:");
    const conn = await instance.connect();
    await conn.run("INSTALL excel; LOAD excel;");
    await conn.run(
      `COPY (SELECT range AS id, repeat('x', 200) AS pad FROM range(50000)) TO '${file}' WITH (FORMAT xlsx, HEADER true, SHEET 'Orders')`,
    );
    conn.closeSync();
    instance.closeSync();

    const reads: number[] = [];
    await using reader = countingReader(await FileRangeReader.open(file), reads);
    expect(await workbookSheets(reader)).toEqual(["Orders"]);
    expect(reads.reduce((sum, n) => sum + n, 0)).toBeLessThan(reader.size / 4);
  });

  it("reads ZIP64 archives, the format of workbooks over 4 GB", async () => {
    const file = path.join(dir, "zip64.xlsx");
    await writeFile(file, Buffer.from(ZIP64_WORKBOOK, "base64"));
    await using reader = await FileRangeReader.open(file);
    expect(await workbookSheets(reader)).toEqual(["Orders & Co", "Second"]);
  });

  it("rejects files that aren't workbooks", async () => {
    const file = path.join(dir, "not.xlsx");
    await writeFile(file, "id,name\n1,Ada\n");
    await using reader = await FileRangeReader.open(file);
    await expect(workbookSheets(reader)).rejects.toThrow("Not a valid .xlsx workbook");
  });

  it("refuses an empty file without reading out of range", async () => {
    const file = path.join(dir, "empty.xlsx");
    await writeFile(file, "");
    await using reader = await FileRangeReader.open(file);
    await expect(workbookSheets(reader)).rejects.toThrow("Not a valid .xlsx workbook");
  });
});
