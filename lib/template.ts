import { Liquid, UndefinedVariableError } from "liquidjs";
import { LRUCache } from "lru-cache";
import type { QueryDialect } from "@/lib/types";
import { NUL } from "@/lib/utils";
import { ident, quote } from "@/lib/database/query";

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

function createEngine(dialect: QueryDialect): Liquid {
  const liquid = new Liquid({
    outputDelimiterLeft: "${",
    outputDelimiterRight: "}",
    templates: {},
    ownPropertyOnly: true,
    strictVariables: true,
    strictFilters: true,
    lenientIf: true,
    outputEscape: (value) => {
      return Array.isArray(value) ? value.join(",") : value;
    },
  });
  liquid.registerFilter("quote", (value) => quote(value, dialect));
  liquid.registerFilter("ident", (name) => ident(name, dialect));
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
