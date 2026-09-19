// @vitest-environment jsdom
import { describe, it, expect, beforeEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { z } from "zod";
import { createLocalStorage } from "@/hooks/localstorage";

describe("createLocalStorage", () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  it("computes schema defaults for object schemas", () => {
    const useSettings = createLocalStorage(
      "test-settings",
      z.object({
        theme: z.enum(["light", "dark"]).default("dark"),
        count: z.number().default(42),
        tags: z.array(z.string()).default(["init"]),
      }),
    );

    const { result } = renderHook(() => useSettings());
    expect(result.current[0]).toEqual({ theme: "dark", count: 42, tags: ["init"] });
  });

  it("handles primitive zod schemas and persists updates", () => {
    const useCounter = createLocalStorage("counter", z.number().default(100));
    const { result } = renderHook(() => useCounter());

    expect(result.current[0]).toBe(100);

    act(() => {
      result.current[1]((prev) => prev + 5);
    });

    expect(result.current[0]).toBe(105);
    expect(window.localStorage.getItem("counter")).toBe("105");
  });

  it("supports partial updates for object schemas", () => {
    const usePrefs = createLocalStorage(
      "user-prefs",
      z.object({
        name: z.string().default("Anonymous"),
        fontSize: z.number().default(14),
        compact: z.boolean().default(false),
      }),
    );
    const { result } = renderHook(() => usePrefs());

    act(() => {
      result.current[1]({ fontSize: 18 });
    });

    expect(result.current[0]).toEqual({ name: "Anonymous", fontSize: 18, compact: false });
    expect(JSON.parse(window.localStorage.getItem("user-prefs")!)).toEqual({
      name: "Anonymous",
      fontSize: 18,
      compact: false,
    });
  });

  it("supports Immer recipe mutations for nested drafts", () => {
    const useTodos = createLocalStorage(
      "todo-list",
      z.object({
        todos: z.array(z.object({ id: z.string(), text: z.string(), done: z.boolean() })).default([]),
        filter: z.enum(["all", "active", "completed"]).default("all"),
      }),
    );
    const { result } = renderHook(() => useTodos());

    act(() => {
      result.current[1]((draft) => {
        draft.todos.push({ id: "1", text: "Buy milk", done: false });
        draft.filter = "active";
      });
    });

    expect(result.current[0]).toEqual({
      todos: [{ id: "1", text: "Buy milk", done: false }],
      filter: "active",
    });
  });

  it("salvages valid fields when stored JSON has corrupted or invalid keys", () => {
    window.localStorage.setItem("corrupted-test", JSON.stringify({ validStr: "good", validNum: "not-a-number" }));

    const useData = createLocalStorage(
      "corrupted-test",
      z.object({
        validStr: z.string().default("fallback-str"),
        validNum: z.number().default(99),
      }),
    );
    const { result } = renderHook(() => useData());

    expect(result.current[0]).toEqual({ validStr: "good", validNum: 99 });
  });

  it("falls back to default on invalid JSON syntax", () => {
    window.localStorage.setItem("bad-json", "{broken: json");

    const useData = createLocalStorage("bad-json", z.object({ count: z.number().default(10) }));
    const { result } = renderHook(() => useData());

    expect(result.current[0]).toEqual({ count: 10 });
  });

  it("resets to default and removes the stored key", () => {
    const useMsg = createLocalStorage("clean-test", z.object({ msg: z.string().default("hello") }));
    const { result } = renderHook(() => useMsg());

    act(() => {
      result.current[1]({ msg: "world" });
    });
    expect(result.current[0]).toEqual({ msg: "world" });

    act(() => {
      result.current[1].remove();
    });

    expect(window.localStorage.getItem("clean-test")).toBeNull();
    expect(result.current[0]).toEqual({ msg: "hello" });
  });

  it("syncs across components sharing the same key", () => {
    const useShared = createLocalStorage("shared-key", z.object({ count: z.number().default(0) }));
    const a = renderHook(() => useShared());
    const b = renderHook(() => useShared());

    act(() => {
      a.result.current[1]({ count: 1 });
    });

    expect(b.result.current[0]).toEqual({ count: 1 });
  });
});
