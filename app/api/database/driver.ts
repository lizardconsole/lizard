import type { DBEngine } from "@/lib/types";

export interface MappedError {
  status: number;
  message: string;
}

export interface Dialect {
  readonly engine: DBEngine;

  ident(name: string): string;

  quote(text: string): string;

  tableRef(catalog: string, schema: string | null, table: string): string;

  placeholder(i: number): string;

  castToText(expr: string): string;

  cast(expr: string, type: string, typeSchema?: string | null): string;

  caseInsensitiveLike(expr: string, placeholder: string): string;

  regexMatch(expr: string, placeholder: string): string;

  dateTrunc(expr: string): string;

  readonly likeEscapeChar: string;

  readonly supportsReturning: boolean;
  readonly supportsArrays: boolean;
  readonly supportsSavepoints: boolean;

  beginReadOnly(): string[];

  mapError(e: unknown): MappedError | null;
}

export interface Driver {
  readonly engine: DBEngine;
  readonly dialect: Dialect | null;
}

export class EngineNotSupportedError extends Error {
  readonly status = 501;
  constructor(engine: DBEngine, what = "engine") {
    super(`${what} "${engine}" is not supported yet`);
    this.name = "EngineNotSupportedError";
  }
}
