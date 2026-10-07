import { Readable, pipeline } from "node:stream";
import Papa from "papaparse";
import { z } from "zod";
import { CrudError } from "@/lib/errors";
import type { ImportFormat, ImportMapping, ImportRecord } from "./result";

export const IMPORT_MAPPING_MAX_BYTES = 1024 * 1024;

const mappingSchema = z.record(z.string(), z.string());

interface MappedStream {
  mapping: ImportMapping;
  rest: AsyncGenerator<Uint8Array>;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mapObject(source: Record<string, unknown>, mapping: ImportMapping): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [from, to] of Object.entries(mapping)) {
    if (Object.hasOwn(source, from)) out[to] = source[from];
  }
  return out;
}

function objectRecord(index: number, value: unknown, mapping: ImportMapping): ImportRecord {
  if (!isPlainObject(value)) return { index, error: "Expected a JSON object" };
  return { index, data: mapObject(value, mapping) };
}

async function* decodeText(bytes: AsyncIterable<Uint8Array>): AsyncGenerator<string> {
  const decoder = new TextDecoder();
  for await (const chunk of bytes) {
    const text = decoder.decode(chunk, { stream: true });
    if (text) yield text;
  }
  const tail = decoder.decode();
  if (tail) yield tail;
}

async function* readCsv(bytes: AsyncIterable<Uint8Array>, mapping: ImportMapping): AsyncGenerator<ImportRecord> {
  const parser = Papa.parse(Papa.NODE_STREAM_INPUT, { skipEmptyLines: true });
  const source = Readable.from(decodeText(bytes));
  pipeline(source, parser, () => {});
  try {
    let columns: [number, string][] | null = null;
    let index = 0;
    for await (const row of parser as AsyncIterable<string[]>) {
      if (!columns) {
        columns = row.flatMap((header, i) => {
          const target = mapping[header];
          return target ? [[i, target] as [number, string]] : [];
        });
        continue;
      }
      const data: Record<string, unknown> = {};
      for (const [i, target] of columns) {
        if (i < row.length) data[target] = row[i] === "" ? null : row[i];
      }
      yield { index: index++, data };
    }
  } finally {
    parser.destroy();
  }
}

async function* readNdjson(bytes: AsyncIterable<Uint8Array>, mapping: ImportMapping): AsyncGenerator<ImportRecord> {
  let index = 0;
  let pending = "";
  function* parseLines(lines: string[]): Generator<ImportRecord> {
    for (const raw of lines) {
      const line = raw.trim();
      if (!line) continue;
      let value: unknown;
      try {
        value = JSON.parse(line);
      } catch {
        yield { index: index++, error: "Invalid JSON" };
        continue;
      }
      yield objectRecord(index++, value, mapping);
    }
  }
  for await (const text of decodeText(bytes)) {
    const lines = (pending + text).split("\n");
    pending = lines.pop() ?? "";
    yield* parseLines(lines);
  }
  yield* parseLines([pending]);
}

async function* readJson(bytes: AsyncIterable<Uint8Array>, mapping: ImportMapping, maxBytes: number): AsyncGenerator<ImportRecord> {
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of bytes) {
    size += chunk.byteLength;
    if (size > maxBytes) throw jsonTooLarge(maxBytes);
    chunks.push(chunk);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
  } catch {
    throw new CrudError("File is not valid JSON");
  }
  if (!Array.isArray(parsed)) throw new CrudError("JSON imports must be an array of objects");
  for (let i = 0; i < parsed.length; i++) yield objectRecord(i, parsed[i], mapping);
}

export function jsonTooLarge(maxBytes: number): CrudError {
  const mb = Math.round((maxBytes / (1024 * 1024)) * 10) / 10;
  return new CrudError(`JSON imports are limited to ${mb} MB — use NDJSON or CSV for larger files`, 413);
}

export function readImportRecords(
  bytes: AsyncIterable<Uint8Array>,
  format: ImportFormat,
  mapping: ImportMapping,
  jsonMaxBytes: number,
): AsyncGenerator<ImportRecord> {
  if (format === "csv") return readCsv(bytes, mapping);
  if (format === "ndjson") return readNdjson(bytes, mapping);
  return readJson(bytes, mapping, jsonMaxBytes);
}

export async function readImportMapping(bytes: AsyncGenerator<Uint8Array>): Promise<MappedStream> {
  const head: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await bytes.next();
    if (done) throw new CrudError("Missing column mapping");
    const newline = value.indexOf(10);
    if (newline === -1) {
      size += value.byteLength;
      if (size > IMPORT_MAPPING_MAX_BYTES) throw new CrudError("Column mapping is too large");
      head.push(value);
      continue;
    }
    head.push(value.subarray(0, newline));
    let mapping;
    try {
      mapping = mappingSchema.parse(JSON.parse(Buffer.concat(head).toString("utf8")));
    } catch {
      throw new CrudError("Invalid column mapping");
    }
    const tail = value.subarray(newline + 1);
    async function* rest(): AsyncGenerator<Uint8Array> {
      if (tail.byteLength > 0) yield tail;
      yield* bytes;
    }
    return { mapping, rest: rest() };
  }
}
