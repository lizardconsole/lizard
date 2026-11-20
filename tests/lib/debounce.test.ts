import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { debounce } from "@/lib/debounce";

describe("debounce", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("calls once with the last arguments after the wait", () => {
    const calls: string[] = [];
    const save = debounce((text: string) => calls.push(text), { wait: 500 });

    save("a");
    save("ab");
    vi.advanceTimersByTime(499);
    expect(calls).toEqual([]);

    save("abc");
    vi.advanceTimersByTime(500);
    expect(calls).toEqual(["abc"]);
  });

  it("flush runs the pending call immediately and only once", () => {
    const calls: string[] = [];
    const save = debounce((text: string) => calls.push(text), { wait: 500 });

    save("draft");
    debounce.flush(save);
    expect(calls).toEqual(["draft"]);

    vi.advanceTimersByTime(1000);
    debounce.flush(save);
    expect(calls).toEqual(["draft"]);
  });

  it("cancel drops the pending call", () => {
    const calls: string[] = [];
    const save = debounce((text: string) => calls.push(text), { wait: 500 });

    save("draft");
    debounce.cancel(save);
    vi.advanceTimersByTime(1000);
    expect(calls).toEqual([]);
  });

  it("keeps separate state per debounced function", () => {
    const calls: string[] = [];
    const saveA = debounce((text: string) => calls.push(`a:${text}`), { wait: 500 });
    const saveB = debounce((text: string) => calls.push(`b:${text}`), { wait: 500 });

    saveA("1");
    saveB("2");
    debounce.cancel(saveA);
    vi.advanceTimersByTime(500);
    expect(calls).toEqual(["b:2"]);
  });
});
