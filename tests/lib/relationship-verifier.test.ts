import { describe, expect, it, vi } from "vitest";
import type { ConnectionConfig, DoctorRelationshipFinding } from "@/lib/types";
import { NEVER_ABORTED } from "@/lib/timeout";

vi.mock("@/app/api/database", () => ({ getClient: vi.fn() }));
vi.mock("@/app/api/database/registry", () => ({ getDialect: vi.fn() }));
vi.mock("@/app/api/database/mongo/client", () => ({
  getMongoDb: vi.fn(async () => ({
    collection(name: string) {
      return {
        aggregate() {
          return {
            toArray(): Promise<unknown[]> {
              if (name === "slow") return new Promise(() => {});
              return Promise.resolve([{ sampled: 10, matched: 10 }]);
            },
          };
        },
      };
    },
  })),
}));

const { RelationshipVerifier } = await import("@/lib/ai/relationship-verifier");

const TIMEOUT_MS = 1_000;
const NOTHING = { verified: [], rejected: [], warnings: [] };

function finding(fromTable: string): DoctorRelationshipFinding {
  return {
    fromSchema: "app",
    fromTable,
    toSchema: "app",
    toTable: "targets",
    pairs: [{ from: "targetId", to: "_id" }],
    label: null,
    joinHint: null,
    note: "",
    sample: null,
  };
}

function verifier(concurrency: number, signal = NEVER_ABORTED) {
  const conn = { id: "c1", engine: "mongo" } as ConnectionConfig;
  return new RelationshipVerifier(conn, {
    sampleRows: 100,
    minMatchRatio: 0.5,
    concurrency,
    timeoutMs: TIMEOUT_MS,
    timezone: "UTC",
    signal,
  });
}

describe("RelationshipVerifier", () => {
  it("keeps a relationship unchecked when its probe never returns", async () => {
    const started = Date.now();
    const result = await verifier(2).batch(NEVER_ABORTED).verify(finding("slow"));
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS * 2);
    expect(result.verified).toHaveLength(1);
    expect(result.warnings[0]).toContain("timed out after 1s");
  });

  it("does not hold a fast probe behind a slow one", async () => {
    const checks = verifier(2).batch(NEVER_ABORTED);
    const slow = checks.verify(finding("slow"));
    const started = Date.now();
    const fast = await checks.verify(finding("fast"));
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS / 2);
    expect(fast.verified[0]?.sample).toEqual({ sampled: 10, matched: 10 });
    await slow;
  });

  it("gives each batch its own probe slots", async () => {
    const v = verifier(1);
    const slow = v.batch(NEVER_ABORTED).verify(finding("slow"));
    const started = Date.now();
    const fast = await v.batch(NEVER_ABORTED).verify(finding("fast"));
    expect(Date.now() - started).toBeLessThan(TIMEOUT_MS / 2);
    expect(fast.verified).toHaveLength(1);
    await slow;
  });

  it("reports nothing once the run is cancelled", async () => {
    const cancel = new AbortController();
    const checks = verifier(1, cancel.signal).batch(NEVER_ABORTED);
    const running = checks.verify(finding("slow"));
    const queued = checks.verify(finding("fast"));
    cancel.abort();
    expect(await running).toEqual(NOTHING);
    expect(await queued).toEqual(NOTHING);
  });

  it("keeps queued relationships unchecked when the batch runs out of time", async () => {
    const deadline = new AbortController();
    const checks = verifier(1).batch(deadline.signal);
    const running = checks.verify(finding("slow"));
    const queued = checks.verify(finding("fast"));
    deadline.abort();
    expect((await running).warnings[0]).toContain("the batch ran out of time");
    expect((await queued).warnings[0]).toContain("the batch ran out of time");
  });
});
