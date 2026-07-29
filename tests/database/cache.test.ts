import { describe, it, expect } from "vitest";
import { DatabaseSync } from "node:sqlite";
import { memo, createStatementCache, invalidateAllMemos } from "@/lib/metadata/cache";

describe("memo", () => {
  it("loads once and serves the cached value", () => {
    let calls = 0;
    const load = memo(() => ++calls);
    expect(load()).toBe(1);
    expect(load()).toBe(1);
    expect(calls).toBe(1);
  });

  it("reloads after invalidate()", () => {
    let calls = 0;
    const load = memo(() => ++calls);
    load();
    load.invalidate();
    expect(load()).toBe(2);
  });

  it("caches an empty result rather than re-querying it every call", () => {
    // A falsy-but-valid value (no overrides configured) is the common case; a
    // truthiness check here would re-run the query on every read.
    let calls = 0;
    const load = memo(() => {
      calls++;
      return [] as string[];
    });
    load();
    load();
    expect(calls).toBe(1);
  });

  it("keys entries by argument", () => {
    const seen: string[] = [];
    const load = memo((id: string) => {
      seen.push(id);
      return id.toUpperCase();
    });
    expect(load("a")).toBe("A");
    expect(load("b")).toBe("B");
    expect(load("a")).toBe("A");
    expect(seen).toEqual(["a", "b"]);
  });

  it("invalidates one key without dropping the others", () => {
    let n = 0;
    const load = memo((id: string) => `${id}${++n}`);
    load("a");
    load("b");
    load.invalidate("a");
    expect(load("a")).toBe("a3");
    expect(load("b")).toBe("b2"); // untouched
  });

  it("invalidates every key when called with no argument", () => {
    let n = 0;
    const load = memo((id: string) => `${id}${++n}`);
    load("a");
    load("b");
    load.invalidate();
    expect(load("a")).toBe("a3");
    expect(load("b")).toBe("b4");
  });

  it("distinguishes multi-argument keys", () => {
    const load = memo((a: string, b: string) => `${a}/${b}`);
    expect(load("x", "y")).toBe("x/y");
    expect(load("y", "x")).toBe("y/x");
    load.invalidate("x", "y");
    expect(load("y", "x")).toBe("y/x");
  });

  it("is cleared by invalidateAllMemos", () => {
    let calls = 0;
    const load = memo(() => ++calls);
    load();
    invalidateAllMemos();
    expect(load()).toBe(2);
  });
});

describe("statement cache", () => {
  it("reuses one compiled statement per SQL string, and re-runs it correctly", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("CREATE TABLE t (id TEXT)");
    const { prepared, clear } = createStatementCache(() => db);

    prepared("INSERT INTO t VALUES (?)").run("a");
    prepared("INSERT INTO t VALUES (?)").run("b");
    expect(prepared("INSERT INTO t VALUES (?)")).toBe(prepared("INSERT INTO t VALUES (?)"));

    const sel = "SELECT id FROM t ORDER BY id";
    expect((prepared(sel).all() as { id: string }[]).map((r) => r.id)).toEqual(["a", "b"]);
    // A reused statement must still see later writes.
    prepared("INSERT INTO t VALUES (?)").run("c");
    expect((prepared(sel).all() as { id: string }[]).map((r) => r.id)).toEqual(["a", "b", "c"]);

    clear();
    expect((prepared(sel).all() as { id: string }[]).map((r) => r.id)).toEqual(["a", "b", "c"]);
  });

  it("opens the database lazily, not at construction", () => {
    let opened = false;
    const { prepared } = createStatementCache(() => {
      opened = true;
      const db = new DatabaseSync(":memory:");
      db.exec("CREATE TABLE t (id TEXT)");
      return db;
    });
    expect(opened).toBe(false);
    prepared("SELECT * FROM t");
    expect(opened).toBe(true);
  });
});
