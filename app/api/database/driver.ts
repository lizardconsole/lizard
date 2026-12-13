import type { ConnectionCatalog, ConnectionConfig, DbEngine } from "@/lib/types";

export interface MappedError {
  status: number;
  message: string;
}

export interface Dialect {
  readonly engine: DbEngine;

  quoteIdent(name: string): string;

  tableRef(catalog: string, schema: string, table: string): string;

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
  readonly engine: DbEngine;
  readonly dialect: Dialect | null;

  introspect(conn: ConnectionConfig): Promise<ConnectionCatalog>;

  defaultSchema(conn: ConnectionConfig): string;
}

export class EngineNotSupportedError extends Error {
  readonly status = 501;
  constructor(engine: DbEngine, what = "engine") {
    super(`${what} "${engine}" is not supported yet`);
    this.name = "EngineNotSupportedError";
  }
}
