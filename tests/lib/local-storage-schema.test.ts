import { describe, it, expect, beforeEach, vi } from "vitest";
import { z } from "zod";
import { createLocalStorage, createLocalStorageSchema } from "@/hooks/use-local-storage";

describe("createLocalStorage", () => {
  const storageMap = new Map<string, string>();

  beforeEach(() => {
    storageMap.clear();
    const mockStorage: Storage = {
      getItem: vi.fn((key: string) => storageMap.get(key) ?? null),
      setItem: vi.fn((key: string, val: string) => {
        storageMap.set(key, val);
      }),
      removeItem: vi.fn((key: string) => {
        storageMap.delete(key);
      }),
      clear: vi.fn(() => storageMap.clear()),
      key: vi.fn((i: number) => Array.from(storageMap.keys())[i] ?? null),
      get length() {
        return storageMap.size;
      },
    };

    // Polyfill window and window.localStorage for test environment
    if (typeof window === "undefined") {
      (globalThis as unknown as { window: unknown }).window = {
        localStorage: mockStorage,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      };
    } else {
      Object.defineProperty(window, "localStorage", {
        value: mockStorage,
        configurable: true,
        writable: true,
      });
    }
  });

  it("extracts schema defaults for raw object shapes", () => {
    const store = createLocalStorage("test-settings", {
      theme: z.enum(["light", "dark"]).default("dark"),
      count: z.number().default(42),
      tags: z.array(z.string()).default(["init"]),
    });

    expect(store.getDefault()).toEqual({
      theme: "dark",
      count: 42,
      tags: ["init"],
    });
    expect(store.getSnapshot()).toEqual({
      theme: "dark",
      count: 42,
      tags: ["init"],
    });
  });

  it("handles primitive zod schemas", () => {
    const store = createLocalStorage("counter", z.number().default(100));

    expect(store.getDefault()).toBe(100);
    expect(store.getSnapshot()).toBe(100);

    store.setSnapshot((prev) => prev + 5);
    expect(store.getSnapshot()).toBe(105);
    expect(window.localStorage.getItem("counter")).toBe("105");
  });

  it("supports partial updates for object schemas", () => {
    const store = createLocalStorage("user-prefs", {
      name: z.string().default("Anonymous"),
      fontSize: z.number().default(14),
      compact: z.boolean().default(false),
    });

    store.setSnapshot({ fontSize: 18 });
    expect(store.getSnapshot()).toEqual({
      name: "Anonymous",
      fontSize: 18,
      compact: false,
    });
    expect(JSON.parse(window.localStorage.getItem("user-prefs")!)).toEqual({
      name: "Anonymous",
      fontSize: 18,
      compact: false,
    });
  });

  it("supports Immer recipe mutations for nested drafts", () => {
    const store = createLocalStorage("todo-list", {
      todos: z.array(z.object({ id: z.string(), text: z.string(), done: z.boolean() })).default([]),
      filter: z.enum(["all", "active", "completed"]).default("all"),
    });

    store.setSnapshot((draft) => {
      draft.todos.push({ id: "1", text: "Buy milk", done: false });
      draft.filter = "active";
    });

    expect(store.getSnapshot()).toEqual({
      todos: [{ id: "1", text: "Buy milk", done: false }],
      filter: "active",
    });
  });

  it("salvages valid fields when stored JSON has corrupted or invalid keys", () => {
    const store = createLocalStorage("corrupted-test", {
      validStr: z.string().default("fallback-str"),
      validNum: z.number().default(99),
    });

    // Write a JSON object with one invalid field
    window.localStorage.setItem("corrupted-test", JSON.stringify({ validStr: "good", validNum: "not-a-number" }));

    // Should keep validStr: "good" and repair validNum with default 99
    expect(store.getSnapshot()).toEqual({
      validStr: "good",
      validNum: 99,
    });
  });

  it("falls back to default on invalid JSON syntax", () => {
    const store = createLocalStorage("bad-json", {
      count: z.number().default(10),
    });

    window.localStorage.setItem("bad-json", "{broken: json");
    expect(store.getSnapshot()).toEqual({ count: 10 });
  });

  it("supports dynamic key overrides per call", () => {
    const store = createLocalStorage({
      status: z.string().default("pending"),
    });

    store.setSnapshot({ status: "active" }, "item-1");
    store.setSnapshot({ status: "done" }, "item-2");

    expect(store.getSnapshot("item-1")).toEqual({ status: "active" });
    expect(store.getSnapshot("item-2")).toEqual({ status: "done" });
  });

  it("clears and removes stored keys cleanly", () => {
    const store = createLocalStorage("clean-test", {
      msg: z.string().default("hello"),
    });

    store.setSnapshot({ msg: "world" });
    expect(store.getSnapshot()).toEqual({ msg: "world" });

    store.clear();
    expect(window.localStorage.getItem("clean-test")).toBeNull();
    expect(store.getSnapshot()).toEqual({ msg: "hello" });
  });

  it("is aliased by createLocalStorageSchema", () => {
    expect(createLocalStorageSchema).toBe(createLocalStorage);
  });
});
