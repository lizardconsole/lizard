import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-scope-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { aiScopedPrefKey, dottedPrefName, prefKey } = await import("@/app/(app)/ai/ai-pref-keys");

describe("ai pref key shape", () => {
  it("is all lowercase and dot-separated", () => {
    expect(dottedPrefName("maxExplorationSteps")).toBe("max.exploration.steps");
    expect(aiScopedPrefKey("wantsDateRange", ["c1"], ["Public"])).toBe("ai.wants.date.range.c1.public");
  });

  it("drops empty segments rather than leaving a dangling separator", () => {
    expect(aiScopedPrefKey("maxExplorationSteps", ["conn-B", "conn-A"], [])).toBe(
      "ai.max.exploration.steps.conn-a,conn-b",
    );
    expect(prefKey("auto.detect.relations", "")).toBe("auto.detect.relations");
  });

  it("is order-independent across connections and schemas", () => {
    expect(aiScopedPrefKey("wantsDateRange", ["b", "a"], ["s2", "s1"])).toBe(
      aiScopedPrefKey("wantsDateRange", ["a", "b"], ["s1", "s2"]),
    );
  });
});

describe("generate-page settings persist per scope + schema", () => {
  beforeAll(() => store.initMetadataDb());

  it("persists with a multi-connection scope", () => {
    const user = auth.createUser({ email: "multi@corp.com", password: "pw12345678", role: "user" });
    const key = aiScopedPrefKey("wantsDateRange", ["id-a", "id-b", "id-c"], []);
    store.setUserPref(user.id, key, true);
    expect(store.getUserPref(user.id, key)).toBe(true);
  });

  it("stores each setting under its own key", () => {
    const user = auth.createUser({ email: "settings@corp.com", password: "pw12345678", role: "user" });
    const conns = ["id-a"];
    store.setUserPref(user.id, aiScopedPrefKey("wantsDateRange", conns, ["public"]), true);
    store.setUserPref(user.id, aiScopedPrefKey("maxExplorationSteps", conns, ["public"]), 14);
    store.setUserPref(user.id, aiScopedPrefKey("autoDetectRelations", conns, ["public"]), true);

    expect(store.getUserPref(user.id, aiScopedPrefKey("wantsDateRange", conns, ["public"]))).toBe(true);
    expect(store.getUserPref(user.id, aiScopedPrefKey("maxExplorationSteps", conns, ["public"]))).toBe(14);
    expect(store.getUserPref(user.id, aiScopedPrefKey("autoDetectRelations", conns, ["public"]))).toBe(true);
  });

  it("separates a different connection set and a different schema set", () => {
    const user = auth.createUser({ email: "settings2@corp.com", password: "pw12345678", role: "user" });
    store.setUserPref(user.id, aiScopedPrefKey("wantsDateRange", ["id-a"], ["public"]), true);

    expect(store.getUserPref(user.id, aiScopedPrefKey("wantsDateRange", ["id-a", "id-b"], ["public"]))).toBeNull();
    expect(store.getUserPref(user.id, aiScopedPrefKey("wantsDateRange", ["id-a"], ["analytics"]))).toBeNull();
  });

  it("keeps settings per user", () => {
    const a = auth.createUser({ email: "s-a@corp.com", password: "pw12345678", role: "user" });
    const b = auth.createUser({ email: "s-b@corp.com", password: "pw12345678", role: "user" });
    const key = aiScopedPrefKey("maxExplorationSteps", ["id-a"], []);
    store.setUserPref(a.id, key, 12);
    expect(store.getUserPref(a.id, key)).toBe(12);
    expect(store.getUserPref(b.id, key)).toBeNull();
  });
});
