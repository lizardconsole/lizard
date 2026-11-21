import { Binary, Decimal128, Int32, Long, ObjectId, type Collection, type Db, type Document, type Filter, type Sort } from "mongodb";
import type { ConnectionConfig, QueryResult, QueryResultColumn } from "@/lib/types";
import { GuardError } from "@/lib/guard/guard-error";
import { MAX_ROWS } from "@/lib/guard/guard";
import { getMongoDb, READ_MAX_TIME_MS } from "./client";
import { serializeDoc, shellLiteral } from "@/lib/mongo";

const COLLECTION_METHODS = ["find", "findOne", "aggregate", "countDocuments", "estimatedDocumentCount", "distinct"] as const;
const CURSOR_METHODS = ["sort", "limit", "skip", "project"] as const;
const FORBIDDEN_OPERATORS = new Set(["$out", "$merge", "$where", "$function", "$accumulator"]);

type CollectionMethod = (typeof COLLECTION_METHODS)[number];
type CursorMethod = (typeof CURSOR_METHODS)[number];

export interface CursorCall {
  method: CursorMethod;
  args: unknown[];
}

export interface ShellCommand {
  collection: string;
  method: CollectionMethod;
  args: unknown[];
  cursor: CursorCall[];
}

export interface ShellRunOptions {
  signal: AbortSignal;
  timezone: string;
  maxRows?: number | undefined;
}

const IDENT_START = /[A-Za-z_$]/;
const IDENT = /[A-Za-z_$][A-Za-z0-9_$]*/y;
const NUMBER = /[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?/y;
const REGEX_FLAGS = /[a-z]*/y;

const ESCAPES: Record<string, string> = { n: "\n", t: "\t", r: "\r", b: "\b", f: "\f", v: "\v", "0": "\0" };

function isCollectionMethod(name: string): name is CollectionMethod {
  return (COLLECTION_METHODS as readonly string[]).includes(name);
}

function isCursorMethod(name: string): name is CursorMethod {
  return (CURSOR_METHODS as readonly string[]).includes(name);
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && Object.getPrototypeOf(value) === Object.prototype;
}

class ShellParser {
  readonly #src: string;
  #pos = 0;

  constructor(src: string) {
    this.#src = src;
  }

  parse(): ShellCommand {
    if (this.#identifier() !== "db") throw this.#error("Query must start with db.<collection>");
    const { collection, method } = this.#target();
    const args = this.#arguments();
    const cursor: CursorCall[] = [];
    while (this.#eat(".")) {
      const name = this.#identifier();
      if (!isCursorMethod(name)) throw this.#error(`Unsupported cursor method .${name}() — use ${CURSOR_METHODS.join(", ")}`);
      cursor.push({ method: name, args: this.#arguments() });
    }
    this.#eat(";");
    this.#skip();
    if (this.#pos < this.#src.length) throw this.#error("Only a single command is allowed");
    return { collection, method, args, cursor };
  }

  #target(): Pick<ShellCommand, "collection" | "method"> {
    if (this.#eat("[")) {
      const collection = this.#collectionName(this.#value());
      this.#expect("]");
      this.#expect(".");
      return { collection, method: this.#method(this.#identifier()) };
    }
    this.#expect(".");
    const first = this.#identifier();
    if (first === "getCollection" && this.#peek() === "(") {
      this.#expect("(");
      const collection = this.#collectionName(this.#value());
      this.#expect(")");
      this.#expect(".");
      return { collection, method: this.#method(this.#identifier()) };
    }
    const parts = [first];
    for (;;) {
      this.#expect(".");
      const name = this.#identifier();
      if (this.#peek() === "(") return { collection: parts.join("."), method: this.#method(name) };
      parts.push(name);
    }
  }

  #collectionName(value: unknown): string {
    if (typeof value !== "string" || value === "") throw this.#error("Collection name must be a non-empty string");
    return value;
  }

  #method(name: string): CollectionMethod {
    if (!isCollectionMethod(name))
      throw this.#error(`Unsupported method .${name}() — the console is read-only: use ${COLLECTION_METHODS.join(", ")}`);
    return name;
  }

  #arguments(): unknown[] {
    this.#expect("(");
    const args: unknown[] = [];
    while (!this.#eat(")")) {
      args.push(this.#value());
      if (!this.#eat(",")) {
        this.#expect(")");
        break;
      }
    }
    return args;
  }

  #value(): unknown {
    const c = this.#peek();
    if (c === "{") return this.#object();
    if (c === "[") return this.#array();
    if (c === '"' || c === "'") return this.#string();
    if (c === "/") return this.#regex();
    if (c !== undefined && /[-+.\d]/.test(c)) return this.#number();
    if (c !== undefined && IDENT_START.test(c)) return this.#word();
    throw this.#error(c === undefined ? "Unexpected end of input" : `Unexpected "${c}"`);
  }

  #object(): Record<string, unknown> {
    this.#expect("{");
    const out: Record<string, unknown> = {};
    while (!this.#eat("}")) {
      const c = this.#peek();
      const key = c === '"' || c === "'" ? this.#string() : c !== undefined && /\d/.test(c) ? String(this.#number()) : this.#identifier();
      this.#expect(":");
      out[key] = this.#value();
      if (!this.#eat(",")) {
        this.#expect("}");
        break;
      }
    }
    return out;
  }

  #array(): unknown[] {
    this.#expect("[");
    const out: unknown[] = [];
    while (!this.#eat("]")) {
      out.push(this.#value());
      if (!this.#eat(",")) {
        this.#expect("]");
        break;
      }
    }
    return out;
  }

  #string(): string {
    this.#skip();
    const quote = this.#src[this.#pos++];
    let out = "";
    while (this.#pos < this.#src.length) {
      const c = this.#src[this.#pos++]!;
      if (c === quote) return out;
      if (c !== "\\") {
        out += c;
        continue;
      }
      const next = this.#src[this.#pos++];
      if (next === undefined) break;
      if (next === "u") {
        const hex = this.#src.slice(this.#pos, this.#pos + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw this.#error("Invalid \\u escape");
        out += String.fromCharCode(parseInt(hex, 16));
        this.#pos += 4;
        continue;
      }
      out += ESCAPES[next] ?? next;
    }
    throw this.#error("Unterminated string");
  }

  #number(): number {
    this.#skip();
    NUMBER.lastIndex = this.#pos;
    const match = NUMBER.exec(this.#src);
    if (!match) throw this.#error("Invalid number");
    this.#pos += match[0].length;
    return Number(match[0]);
  }

  #regex(): RegExp {
    this.#skip();
    const start = ++this.#pos;
    let inClass = false;
    while (this.#pos < this.#src.length) {
      const c = this.#src[this.#pos]!;
      if (c === "\\") this.#pos++;
      else if (c === "[") inClass = true;
      else if (c === "]") inClass = false;
      else if (c === "/" && !inClass) break;
      else if (c === "\n") break;
      this.#pos++;
    }
    if (this.#src[this.#pos] !== "/") throw this.#error("Unterminated regular expression");
    const pattern = this.#src.slice(start, this.#pos++);
    REGEX_FLAGS.lastIndex = this.#pos;
    const flags = REGEX_FLAGS.exec(this.#src)?.[0] ?? "";
    this.#pos += flags.length;
    try {
      return new RegExp(pattern, flags);
    } catch (e) {
      throw this.#error(e instanceof Error ? e.message : "Invalid regular expression");
    }
  }

  #word(): unknown {
    const word = this.#identifier();
    if (word === "true") return true;
    if (word === "false") return false;
    if (word === "null" || word === "undefined") return null;
    if (word === "new") return this.#construct(this.#identifier());
    if (this.#peek() === "(") return this.#construct(word);
    throw this.#error(`Unknown identifier "${word}" — variables are not supported`);
  }

  #construct(name: string): unknown {
    const [first, second] = this.#arguments();
    try {
      switch (name) {
        case "ObjectId":
          return first === undefined ? new ObjectId() : new ObjectId(String(first));
        case "ISODate":
        case "Date": {
          const date = first === undefined ? new Date() : new Date(first as string | number);
          if (Number.isNaN(date.getTime())) throw new Error(`Invalid date ${JSON.stringify(first)}`);
          return date;
        }
        case "NumberLong":
          return Long.fromString(String(first ?? 0));
        case "NumberInt":
          return new Int32(Number(first ?? 0));
        case "NumberDecimal":
          return Decimal128.fromString(String(first ?? 0));
        case "RegExp":
          return new RegExp(String(first ?? ""), second === undefined ? undefined : String(second));
      }
    } catch (e) {
      throw this.#error(`${name}(): ${e instanceof Error ? e.message : String(e)}`);
    }
    throw this.#error(`Unsupported function ${name}()`);
  }

  #identifier(): string {
    this.#skip();
    IDENT.lastIndex = this.#pos;
    const match = IDENT.exec(this.#src);
    if (!match) throw this.#error("Expected a name");
    this.#pos += match[0].length;
    return match[0];
  }

  #skip(): void {
    for (;;) {
      while (this.#pos < this.#src.length && /\s/.test(this.#src[this.#pos]!)) this.#pos++;
      if (this.#src.startsWith("//", this.#pos)) {
        const end = this.#src.indexOf("\n", this.#pos);
        this.#pos = end === -1 ? this.#src.length : end;
      } else if (this.#src.startsWith("/*", this.#pos)) {
        const end = this.#src.indexOf("*/", this.#pos + 2);
        if (end === -1) throw this.#error("Unterminated comment");
        this.#pos = end + 2;
      } else {
        return;
      }
    }
  }

  #peek(): string | undefined {
    this.#skip();
    return this.#src[this.#pos];
  }

  #eat(token: string): boolean {
    if (this.#peek() !== token) return false;
    this.#pos++;
    return true;
  }

  #expect(token: string): void {
    if (!this.#eat(token)) {
      const found = this.#src[this.#pos];
      throw this.#error(`Expected "${token}"${found === undefined ? " but the query ended" : ` but found "${found}"`}`);
    }
  }

  #error(message: string): GuardError {
    const before = this.#src.slice(0, this.#pos);
    const line = before.split("\n").length;
    const column = this.#pos - before.lastIndexOf("\n");
    return new GuardError(`${message} (line ${line}, column ${column})`);
  }
}

function assertReadOnly(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertReadOnly);
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, nested] of Object.entries(value)) {
    if (FORBIDDEN_OPERATORS.has(key)) throw new GuardError(`${key} is not allowed in the query console`);
    assertReadOnly(nested);
  }
}

export function parseMongoShell(script: string): ShellCommand {
  const command = new ShellParser(script).parse();
  assertReadOnly(command.args);
  command.cursor.forEach((call) => assertReadOnly(call.args));
  return command;
}

function filterArg(value: unknown): Filter<Document> {
  if (value === undefined) return {};
  if (!isPlainObject(value)) throw new GuardError('The filter must be an object, e.g. { status: "active" }');
  return value;
}

function objectArg(value: unknown, label: string): Document {
  if (!isPlainObject(value)) throw new GuardError(`${label} expects an object`);
  return value;
}

function countArg(value: unknown, label: string): number {
  const n = value instanceof Int32 || value instanceof Long ? Number(value.toString()) : value;
  if (typeof n !== "number" || !Number.isInteger(n) || n < 0) throw new GuardError(`${label} expects a non-negative integer`);
  return n;
}

async function runFind(coll: Collection, command: ShellCommand, signal: AbortSignal, fetchLimit: number): Promise<Document[]> {
  const [filter, projection] = command.args;
  const cursor = coll.find(filterArg(filter), {
    ...(projection !== undefined && { projection: objectArg(projection, "find() projection") }),
    maxTimeMS: READ_MAX_TIME_MS,
    signal,
  });
  let limit = command.method === "findOne" ? 1 : fetchLimit;
  for (const { method, args } of command.cursor) {
    const [arg] = args;
    if (method === "sort") cursor.sort(objectArg(arg, ".sort()") as Sort);
    else if (method === "project") cursor.project(objectArg(arg, ".project()"));
    else if (method === "skip") cursor.skip(countArg(arg, ".skip()"));
    else {
      const n = countArg(arg, ".limit()");
      if (n > 0) limit = Math.min(n, limit);
    }
  }
  return cursor.limit(limit).toArray();
}

async function executeCommand(db: Db, command: ShellCommand, signal: AbortSignal, fetchLimit: number): Promise<Document[]> {
  const coll = db.collection(command.collection);
  const [first, second] = command.args;
  const [chained] = command.cursor;
  if (chained && command.method !== "find") throw new GuardError(`.${chained.method}() can only follow find()`);
  switch (command.method) {
    case "find":
    case "findOne":
      return runFind(coll, command, signal, fetchLimit);
    case "aggregate": {
      if (!Array.isArray(first)) throw new GuardError("aggregate() expects an array of pipeline stages");
      return coll.aggregate([...first, { $limit: fetchLimit }], { maxTimeMS: READ_MAX_TIME_MS, allowDiskUse: true, signal }).toArray();
    }
    case "countDocuments":
      return [{ count: await coll.countDocuments(filterArg(first), { maxTimeMS: READ_MAX_TIME_MS, signal }) }];
    case "estimatedDocumentCount": {
      const res = await db.command({ count: command.collection, maxTimeMS: READ_MAX_TIME_MS }, { signal });
      return [{ count: res.n }];
    }
    case "distinct": {
      if (typeof first !== "string" || first === "") throw new GuardError('distinct() expects a field name, e.g. distinct("status")');
      const res = await db.command(
        { distinct: command.collection, key: first, query: filterArg(second), maxTimeMS: READ_MAX_TIME_MS },
        { signal },
      );
      const values: unknown[] = res.values ?? [];
      return values.slice(0, fetchLimit).map((value) => ({ [first]: value }));
    }
  }
}

function bsonTypeName(value: unknown): string {
  if (value instanceof ObjectId) return "objectid";
  if (value instanceof Date) return "timestamp";
  if (value instanceof Decimal128) return "decimal";
  if (value instanceof Long) return "bigint";
  if (value instanceof Int32) return "integer";
  if (value instanceof Binary) return "binary";
  if (typeof value === "number") return Number.isInteger(value) ? "integer" : "double";
  if (typeof value === "boolean") return "boolean";
  if (typeof value === "string") return "varchar";
  return "json";
}

function resultColumns(docs: Document[]): QueryResultColumn[] {
  const types = new Map<string, string | null>();
  for (const doc of docs) {
    for (const [key, value] of Object.entries(doc)) {
      if (types.get(key)) continue;
      types.set(key, value === null || value === undefined ? null : bsonTypeName(value));
    }
  }
  return [...types].map(([name, type]) => ({ name, type: type ?? "unknown" }));
}

const COMPARISON_OPERATORS = new Set(["$eq", "$ne", "$gt", "$gte", "$lt", "$lte", "$in", "$nin"]);
const LOGICAL_OPERATORS = new Set(["$and", "$or", "$nor"]);
const MAX_MISMATCH_CHECKS = 5;

interface StringComparison {
  path: string;
  value: string;
}

function commandFilters(command: ShellCommand): unknown[] {
  const [first, second] = command.args;
  if (command.method === "estimatedDocumentCount") return [];
  if (command.method === "distinct") return [second];
  if (command.method !== "aggregate") return [first];
  if (!Array.isArray(first)) return [];
  const leading = first.findIndex((stage) => !isPlainObject(stage) || !("$match" in stage));
  return first.slice(0, leading === -1 ? first.length : leading).map((stage) => (stage as Document).$match);
}

function comparedValues(condition: unknown): unknown[] {
  if (!isPlainObject(condition)) return [condition];
  return Object.entries(condition).flatMap(([op, value]) => (COMPARISON_OPERATORS.has(op) ? (Array.isArray(value) ? value : [value]) : []));
}

function stringComparisons(filter: unknown, found: StringComparison[]): void {
  if (!isPlainObject(filter)) return;
  for (const [key, condition] of Object.entries(filter)) {
    if (LOGICAL_OPERATORS.has(key) && Array.isArray(condition)) condition.forEach((nested) => stringComparisons(nested, found));
    if (key.startsWith("$")) continue;
    for (const value of comparedValues(condition)) if (typeof value === "string") found.push({ path: key, value });
  }
}

function valueAt(doc: unknown, path: string): unknown {
  let current = doc;
  for (const part of path.split(".")) {
    if (Array.isArray(current)) current = current[0];
    if (!isPlainObject(current)) return undefined;
    current = current[part];
  }
  return Array.isArray(current) ? current[0] : current;
}

export async function explainEmptyMongoResult(conn: ConnectionConfig, script: string, signal: AbortSignal): Promise<string[]> {
  const command = parseMongoShell(script);
  const comparisons: StringComparison[] = [];
  for (const filter of commandFilters(command)) stringComparisons(filter, comparisons);
  const byPath = new Map(comparisons.map((c) => [c.path, c.value]));
  const coll = (await getMongoDb(conn, "read")).collection(command.collection);

  const hints: string[] = [];
  for (const [path, value] of [...byPath].slice(0, MAX_MISMATCH_CHECKS)) {
    const stored = await coll.findOne(
      { [path]: { $exists: true, $not: { $type: "string" } } },
      { projection: { [path]: 1 }, maxTimeMS: READ_MAX_TIME_MS, signal },
    );
    const sample = valueAt(stored, path);
    if (sample === undefined || sample === null || isPlainObject(sample)) continue;
    hints.push(
      `"${path}" is stored as values like ${shellLiteral(sample)}, but the query compares it with the string ${JSON.stringify(value)}.`,
    );
  }
  return hints;
}

export async function runMongoShell(
  conn: ConnectionConfig,
  script: string,
  { signal, timezone, maxRows }: ShellRunOptions,
): Promise<QueryResult> {
  const command = parseMongoShell(script);
  const rowLimit = Math.max(1, Math.min(Math.trunc(maxRows ?? MAX_ROWS), MAX_ROWS));
  const started = Date.now();
  const db = await getMongoDb(conn, "read");
  const docs = await executeCommand(db, command, signal, rowLimit + 1);
  const truncated = docs.length > rowLimit;
  const kept = truncated ? docs.slice(0, rowLimit) : docs;
  return {
    columns: resultColumns(kept),
    rows: kept.map((doc) => serializeDoc(doc, timezone)),
    rowCount: kept.length,
    truncated,
    durationMs: Date.now() - started,
    connections: [conn.name],
    sql: script,
  };
}
