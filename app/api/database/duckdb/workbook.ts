import { inflateSync, strFromU8 } from "fflate";
import type { RangeReader } from "@/lib/data-storage/range-reader";

interface CentralDirectory {
  offset: number;
  size: number;
}

interface ZipEntry {
  method: number;
  compressedSize: number;
  localOffset: number;
}

const WORKBOOK_ENTRY = "xl/workbook.xml";
const SHEET_NAME = /<(?:\w+:)?sheet\b[^>]*\bname="([^"]*)"/g;

const END_SIGNATURE = 0x06054b50;
const ZIP64_LOCATOR_SIGNATURE = 0x07064b50;
const ZIP64_END_SIGNATURE = 0x06064b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const LOCAL_SIGNATURE = 0x04034b50;
const END_SIZE = 22;
const ZIP64_LOCATOR_SIZE = 20;
const ZIP64_END_SIZE = 56;
const CENTRAL_HEADER_SIZE = 46;
const LOCAL_HEADER_SIZE = 30;
const MAX_COMMENT = 0xffff;
const ZIP64_EXTRA = 0x0001;
const MAX_32 = 0xffffffff;
const STORED = 0;
const DEFLATED = 8;
const MAX_METADATA_BYTES = 64 * 1024 * 1024;

const INVALID = "Not a valid .xlsx workbook";

function view(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

async function readExact(reader: RangeReader, offset: number, length: number): Promise<Uint8Array> {
  if (length > MAX_METADATA_BYTES) throw new Error(INVALID);
  const bytes = await reader.read(offset, length);
  if (bytes.length !== length) throw new Error(INVALID);
  return bytes;
}

async function zip64Directory(reader: RangeReader, endOffset: number): Promise<CentralDirectory> {
  if (endOffset < ZIP64_LOCATOR_SIZE) throw new Error(INVALID);
  const locator = view(await readExact(reader, endOffset - ZIP64_LOCATOR_SIZE, ZIP64_LOCATOR_SIZE));
  if (locator.getUint32(0, true) !== ZIP64_LOCATOR_SIGNATURE) throw new Error(INVALID);
  const recordOffset = Number(locator.getBigUint64(8, true));
  const record = view(await readExact(reader, recordOffset, ZIP64_END_SIZE));
  if (record.getUint32(0, true) !== ZIP64_END_SIGNATURE) throw new Error(INVALID);
  return { size: Number(record.getBigUint64(40, true)), offset: Number(record.getBigUint64(48, true)) };
}

async function centralDirectory(reader: RangeReader): Promise<CentralDirectory> {
  if (reader.size < END_SIZE) throw new Error(INVALID);
  const tailLength = Math.min(reader.size, END_SIZE + MAX_COMMENT);
  const tailStart = reader.size - tailLength;
  const tail = await readExact(reader, tailStart, tailLength);
  const data = view(tail);
  for (let i = tailLength - END_SIZE; i >= 0; i--) {
    if (data.getUint32(i, true) !== END_SIGNATURE) continue;
    const size = data.getUint32(i + 12, true);
    const offset = data.getUint32(i + 16, true);
    if (size === MAX_32 || offset === MAX_32) return zip64Directory(reader, tailStart + i);
    return { size, offset };
  }
  throw new Error(INVALID);
}

function zip64Values(data: DataView, start: number, end: number): bigint[] {
  for (let at = start; at + 4 <= end; ) {
    const id = data.getUint16(at, true);
    const length = data.getUint16(at + 2, true);
    if (id === ZIP64_EXTRA) {
      const values: bigint[] = [];
      for (let v = at + 4; v + 8 <= at + 4 + length; v += 8) values.push(data.getBigUint64(v, true));
      return values;
    }
    at += 4 + length;
  }
  return [];
}

function findEntry(directory: Uint8Array, name: string): ZipEntry | null {
  const data = view(directory);
  for (let at = 0; at + CENTRAL_HEADER_SIZE <= directory.length; ) {
    if (data.getUint32(at, true) !== CENTRAL_SIGNATURE) throw new Error(INVALID);
    const nameLength = data.getUint16(at + 28, true);
    const extraLength = data.getUint16(at + 30, true);
    const commentLength = data.getUint16(at + 32, true);
    const nameStart = at + CENTRAL_HEADER_SIZE;
    if (strFromU8(directory.subarray(nameStart, nameStart + nameLength)) === name) {
      const extra = zip64Values(data, nameStart + nameLength, nameStart + nameLength + extraLength);
      let next = 0;
      const uncompressed = data.getUint32(at + 24, true);
      if (uncompressed === MAX_32) next++;
      let compressedSize = data.getUint32(at + 20, true);
      if (compressedSize === MAX_32) compressedSize = Number(extra[next++] ?? 0n);
      let localOffset = data.getUint32(at + 42, true);
      if (localOffset === MAX_32) localOffset = Number(extra[next] ?? 0n);
      return { method: data.getUint16(at + 10, true), compressedSize, localOffset };
    }
    at = nameStart + nameLength + extraLength + commentLength;
  }
  return null;
}

async function readEntry(reader: RangeReader, entry: ZipEntry): Promise<Uint8Array> {
  const header = view(await readExact(reader, entry.localOffset, LOCAL_HEADER_SIZE));
  if (header.getUint32(0, true) !== LOCAL_SIGNATURE) throw new Error(INVALID);
  const dataOffset = entry.localOffset + LOCAL_HEADER_SIZE + header.getUint16(26, true) + header.getUint16(28, true);
  const compressed = await readExact(reader, dataOffset, entry.compressedSize);
  if (entry.method === STORED) return compressed;
  if (entry.method === DEFLATED) return inflateSync(compressed);
  throw new Error(INVALID);
}

function decodeXml(value: string): string {
  return value.replaceAll("&quot;", '"').replaceAll("&apos;", "'").replaceAll("&lt;", "<").replaceAll("&gt;", ">").replaceAll("&amp;", "&");
}

export async function workbookSheets(reader: RangeReader): Promise<string[]> {
  const { offset, size } = await centralDirectory(reader);
  const entry = findEntry(await readExact(reader, offset, size), WORKBOOK_ENTRY);
  if (!entry) throw new Error(INVALID);
  const workbook = strFromU8(await readEntry(reader, entry));
  return [...workbook.matchAll(SHEET_NAME)].map((match) => decodeXml(match[1]!));
}
