import type { DatabaseSync, StatementSync } from "node:sqlite";

export interface StatementCache {
  prepared(sql: string): StatementSync;
  clear(): void;
}

export function createStatementCache(getDb: () => DatabaseSync): StatementCache {
  const statements = new Map<string, StatementSync>();
  return {
    prepared(sql) {
      let s = statements.get(sql);
      if (!s) {
        s = getDb().prepare(sql);
        statements.set(sql, s);
      }
      return s;
    },
    clear() {
      statements.clear();
    },
  };
}

export interface Memo<T, A extends unknown[] = []> {
  (...args: A): T;
  invalidate(...args: [] | A): void;
}

const allMemos: { invalidate(): void }[] = [];

function keyOf(args: unknown[]): string {
  if (args.length === 0) return "";
  if (args.length === 1 && typeof args[0] === "string") return args[0];
  return JSON.stringify(args);
}

export function memo<T, A extends unknown[] = []>(load: (...args: A) => T): Memo<T, A> {
  const values = new Map<string, T>();
  const get = ((...args: A) => {
    const key = keyOf(args);
    if (!values.has(key)) values.set(key, load(...args));
    return values.get(key) as T;
  }) as Memo<T, A>;
  get.invalidate = (...args: unknown[]) => {
    if (args.length === 0) values.clear();
    else values.delete(keyOf(args));
  };
  allMemos.push(get);
  return get;
}

export function invalidateAllMemos(): void {
  for (const m of allMemos) m.invalidate();
}
