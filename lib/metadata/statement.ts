import "server-only";
import { sql } from "kysely";
import { db, type Param, type Row } from "./db";

interface QuotedSpan {
  opener: string;
  closer: string;
}

const QUOTED_SPANS: QuotedSpan[] = [
  { opener: "'", closer: "'" },
  { opener: '"', closer: '"' },
  { opener: "--", closer: "\n" },
  { opener: "/*", closer: "*/" },
  { opener: "$$", closer: "$$" },
];

function splitPlaceholders(text: string): string[] {
  const fragments: string[] = [];
  let start = 0;
  let i = 0;
  while (i < text.length) {
    const span = QUOTED_SPANS.find(({ opener }) => text.startsWith(opener, i));
    if (span) {
      const end = text.indexOf(span.closer, i + span.opener.length);
      if (end === -1) break;
      i = end + span.closer.length;
      continue;
    }
    if (text[i] === "?") {
      fragments.push(text.slice(start, i));
      start = i + 1;
    }
    i++;
  }
  fragments.push(text.slice(start));
  return fragments;
}

export interface RunResult {
  changes: number;
}

export class Statement {
  readonly #text: string;

  constructor(text: string) {
    this.#text = text;
  }

  #compile(params: Param[]) {
    const fragments = splitPlaceholders(this.#text);
    if (fragments.length !== params.length + 1) {
      throw new Error(`Metadata query expects ${fragments.length - 1} parameters but got ${params.length}: ${this.#text}`);
    }
    return sql<Row>(Object.assign(fragments, { raw: fragments }), ...params);
  }

  async get<T = Row>(...params: Param[]): Promise<T | undefined> {
    const { rows } = await this.#compile(params).execute(db());
    return rows[0] as T | undefined;
  }

  async all<T = Row>(...params: Param[]): Promise<T[]> {
    const { rows } = await this.#compile(params).execute(db());
    return rows as T[];
  }

  async run(...params: Param[]): Promise<RunResult> {
    const result = await this.#compile(params).execute(db());
    return { changes: Number(result.numAffectedRows ?? 0) };
  }
}

export function statement(text: string): Statement {
  return new Statement(text);
}
