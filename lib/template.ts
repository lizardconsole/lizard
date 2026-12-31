import { Liquid, UndefinedVariableError } from "liquidjs";
import { LRUCache } from "lru-cache";
import { format, isValid } from "date-fns";
import type { QueryDialect } from "@/lib/types";
import { endOfUnit, startOfUnit } from "@/lib/date";
import { NUL, toArray, toNumber } from "@/lib/utils";
import { escapeRegex, ident, quote } from "@/lib/database/query";

type ParsedTemplate = ReturnType<Liquid["parse"]>;

export type TemplateData = Record<string, unknown>;

export class TemplateVariableError extends Error {
  readonly variable: string;
  constructor(variable: string) {
    super(`Unknown variable "${variable}"`);
    this.name = "TemplateVariableError";
    this.variable = variable;
  }
}

const BLOCK_OPEN = "[[";
const BLOCK_CLOSE = "]]";
const UNDEFINED_VARIABLE = "undefined variable: ";

const ISO_TIMESTAMP = "yyyy-MM-dd'T'HH:mm:ss";

function escapeText(value: unknown, escape: (text: string) => string): unknown[] {
  return toArray(value).map((item) => (typeof item === "number" ? item : escape(String(item))));
}

function escapeLike(text: string): string {
  return text.replaceAll("\\", "\\\\").replaceAll("%", "\\%").replaceAll("_", "\\_");
}

function finiteNumber(value: unknown): number {
  const number = toNumber(value);
  if (!Number.isFinite(number)) throw new Error(`"${value}" is not a number`);
  return number;
}

function wholeNumber(value: unknown): number {
  const number = finiteNumber(value);
  if (!Number.isInteger(number)) throw new Error(`"${value}" is not a whole number`);
  return number;
}

function toDate(value: unknown): Date {
  if (value instanceof Date) return value;
  const date = new Date(typeof value === "number" ? value : String(value));
  if (!isValid(date)) throw new Error(`"${value}" is not a date`);
  return date;
}

function requireDate(value: unknown): Date {
  if (value instanceof Date) return value;
  throw new Error(`"${value}" is not a date`);
}

function dateLiteral(date: Date, dialect: QueryDialect): string {
  const iso = format(date, ISO_TIMESTAMP);
  if (dialect === "mongo") return `ISODate(${JSON.stringify(iso)})`;
  return `TIMESTAMP ${quote(iso, dialect)}`;
}

function outputValue(value: unknown, dialect: QueryDialect): unknown {
  if (value instanceof Date) return dateLiteral(value, dialect);
  if (Array.isArray(value)) return value.join(",");
  return value;
}

function quoteValue(value: unknown, dialect: QueryDialect): string | number {
  if (value instanceof Date) return quote(format(value, ISO_TIMESTAMP), dialect);
  return quote(value, dialect);
}

function createEngine(dialect: QueryDialect): Liquid {
  const liquid = new Liquid({
    outputDelimiterLeft: "${",
    outputDelimiterRight: "}",
    templates: {},
    ownPropertyOnly: true,
    strictVariables: true,
    strictFilters: true,
    lenientIf: true,
    outputEscape: (value) => outputValue(value, dialect) as string,
  });
  liquid.registerFilter("quote", (value) => quoteValue(value, dialect));
  liquid.registerFilter("ident", (name) => ident(name, dialect));
  liquid.registerFilter("noRegex", (value) => escapeText(value, escapeRegex));
  liquid.registerFilter("noLike", (value) => escapeText(value, escapeLike));
  liquid.registerFilter("number", finiteNumber);
  liquid.registerFilter("int", wholeNumber);
  liquid.registerFilter("timestamp", toDate);
  liquid.registerFilter("start", (value, unit = "day", shift = 0) => startOfUnit(requireDate(value), unit, wholeNumber(shift)));
  liquid.registerFilter("end", (value, unit = "day", shift = 0) => endOfUnit(requireDate(value), unit, wholeNumber(shift)));
  return liquid;
}

const SQL = createEngine("postgres");

const ENGINES: Record<QueryDialect, Liquid> = {
  postgres: SQL,
  duckdb: SQL,
  mysql: createEngine("mysql"),
  mongo: createEngine("mongo"),
};

const PARSED = new LRUCache<string, ParsedTemplate>({ max: 500 });

function parsed(content: string, dialect: QueryDialect): ParsedTemplate {
  const key = `${dialect}${NUL}${content}`;
  const hit = PARSED.get(key);
  if (hit) return hit;
  const templates = ENGINES[dialect].parse(withOptionalTags(content));
  PARSED.set(key, templates);
  return templates;
}

function undefinedVariableName(error: UndefinedVariableError): string {
  const start = error.message.indexOf(UNDEFINED_VARIABLE) + UNDEFINED_VARIABLE.length;
  const rest = error.message.slice(start);
  const end = [",", ".", "["].map((stop) => rest.indexOf(stop)).filter((i) => i >= 0);
  return rest.slice(0, Math.min(rest.length, ...end)).trim();
}

export function template(content: string, data: TemplateData, dialect: QueryDialect = "postgres"): string {
  try {
    return ENGINES[dialect].renderSync(parsed(content, dialect), data);
  } catch (e) {
    if (e instanceof UndefinedVariableError) throw new TemplateVariableError(undefinedVariableName(e));
    throw e;
  }
}

export function assertTemplate(content: string, dialect: QueryDialect): void {
  parsed(content, dialect);
}

export function templateVariables(content: string): string[] {
  try {
    return [...new Set(SQL.globalVariablesSync(content))];
  } catch {
    return [];
  }
}

function withOptionalTags(source: string): string {
  let out = "";
  let i = 0;

  while (i < source.length) {
    const skipped = skipNonCode(source, i);
    if (skipped > i) {
      out += source.slice(i, skipped);
      i = skipped;
      continue;
    }

    if (!source.startsWith(BLOCK_OPEN, i)) {
      out += source[i];
      i += 1;
      continue;
    }

    const end = findBlockEnd(source, i + BLOCK_OPEN.length);
    if (end === -1) {
      out += source.slice(i);
      break;
    }

    out += optionalTag(source.slice(i + BLOCK_OPEN.length, end));
    i = end + BLOCK_CLOSE.length;
  }

  return out;
}

function optionalTag(body: string): string {
  const referenced = templateVariables(body);
  if (referenced.length === 0) return `${BLOCK_OPEN}${body}${BLOCK_CLOSE}`;
  return `{% if ${referenced.join(" and ")} %}${body}{% endif %}`;
}

function findBlockEnd(source: string, from: number): number {
  let i = from;
  while (i < source.length) {
    const skipped = skipNonCode(source, i);
    if (skipped > i) {
      i = skipped;
      continue;
    }
    if (source.startsWith(BLOCK_CLOSE, i)) return i;
    i += 1;
  }
  return -1;
}

function skipNonCode(source: string, i: number): number {
  const ch = source[i];

  if (ch === "'" || ch === '"') {
    let j = i + 1;
    while (j < source.length) {
      if (source[j] === ch && source[j + 1] === ch) j += 2;
      else if (source[j] === ch) return j + 1;
      else j += 1;
    }
    return source.length;
  }

  if (source.startsWith("--", i)) {
    const nl = source.indexOf("\n", i);
    return nl === -1 ? source.length : nl;
  }

  if (source.startsWith("/*", i)) {
    const close = source.indexOf("*/", i + 2);
    return close === -1 ? source.length : close + 2;
  }

  return i;
}
