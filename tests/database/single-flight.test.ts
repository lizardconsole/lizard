import { describe, it, expect } from "vitest";
import { SingleFlight } from "@/lib/single-flight";
import { NEVER_ABORTED } from "@/lib/timeout";

describe("SingleFlight", () => {
  it("runs one execution for concurrent identical keys", async () => {
    // The cold-dashboard case: every panel misses the cache in the same tick.
    const flight = new SingleFlight<number>();
    let runs = 0;
    const work = async () => {
      runs++;
      await new Promise((r) => setTimeout(r, 5));
      return 42;
    };
    const results = await Promise.all(
      Array.from({ length: 20 }, () => flight.run("same", NEVER_ABORTED, work)),
    );
    expect(runs).toBe(1);
    expect(results).toEqual(Array(20).fill(42));
    expect(flight.pending).toBe(0);
  });

  it("keeps distinct keys independent", async () => {
    const flight = new SingleFlight<string>();
    let runs = 0;
    const results = await Promise.all(
      ["a", "b", "c"].map((k) =>
        flight.run(k, NEVER_ABORTED, async () => {
          runs++;
          return k;
        }),
      ),
    );
    expect(runs).toBe(3);
    expect(results).toEqual(["a", "b", "c"]);
  });

  it("does not cancel the shared work when only one waiter aborts", async () => {
    const flight = new SingleFlight<string>();
    const giveUp = new AbortController();
    let cancelled = false;

    const work = (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        signal.addEventListener("abort", () => {
          cancelled = true;
        });
        setTimeout(() => resolve("done"), 20);
      });

    const stayer = flight.run("k", NEVER_ABORTED, work);
    const leaver = flight.run("k", giveUp.signal, work);
    giveUp.abort();

    await expect(leaver).rejects.toThrow();
    await expect(stayer).resolves.toBe("done");
    expect(cancelled).toBe(false);
  });

  it("cancels the shared work once the last waiter aborts", async () => {
    const flight = new SingleFlight<string>();
    const a = new AbortController();
    const b = new AbortController();
    let cancelled = false;

    const work = (signal: AbortSignal) =>
      new Promise<string>((resolve) => {
        signal.addEventListener("abort", () => {
          cancelled = true;
          resolve("interrupted");
        });
        setTimeout(() => resolve("done"), 50);
      });

    const first = flight.run("k", a.signal, work);
    const second = flight.run("k", b.signal, work);
    a.abort();
    b.abort();

    await expect(first).rejects.toThrow();
    await expect(second).rejects.toThrow();
    expect(cancelled).toBe(true);
  });

  it("fails fast for a caller whose signal is already aborted", async () => {
    const flight = new SingleFlight<string>();
    let runs = 0;
    const aborted = AbortSignal.abort(new Error("gone"));

    await expect(flight.run("k", aborted, async () => (runs++, "value"))).rejects.toThrow("gone");
    expect(runs).toBe(0);
    expect(flight.pending).toBe(0);
  });

  it("starts a fresh flight after a failure instead of replaying it", async () => {
    const flight = new SingleFlight<string>();
    let attempt = 0;
    const work = async () => {
      attempt++;
      if (attempt === 1) throw new Error("boom");
      return "recovered";
    };

    await expect(flight.run("k", NEVER_ABORTED, work)).rejects.toThrow("boom");
    await expect(flight.run("k", NEVER_ABORTED, work)).resolves.toBe("recovered");
    expect(attempt).toBe(2);
  });
});
