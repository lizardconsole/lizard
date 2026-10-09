import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("scope");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { genKey } = await import("@/lib/gen-key");

function aiScopedPrefKey(name: string, connectionIds: string[], schemas: string[]): string {
  return genKey("ai", name, connectionIds.toSorted().join(","), schemas.toSorted().join(","));
}

describe("ai pref key shape", () => {
  it("is all lowercase and dot-separated", () => {
    expect(aiScopedPrefKey("wantsDateRange", ["c1"], ["Public"])).toBe("ai.wantsdaterange.c1.public");
  });

  it("drops empty segments rather than leaving a dangling separator", () => {
    expect(aiScopedPrefKey("maxExplorationSteps", ["conn-B", "conn-A"], [])).toBe("ai.maxexplorationsteps.conn-a,conn-b");
  });

  it("is order-independent across connections and schemas", () => {
    expect(aiScopedPrefKey("wantsDateRange", ["b", "a"], ["s2", "s1"])).toBe(aiScopedPrefKey("wantsDateRange", ["a", "b"], ["s1", "s2"]));
  });
});

describe("generate-page settings persist per scope + schema", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("persists with a multi-connection scope", async () => {
    const user = await auth.createUser({ email: "multi@corp.com", password: "pw12345678", role: "user" });
    const key = aiScopedPrefKey("wantsDateRange", ["id-a", "id-b", "id-c"], []);
    await store.setUserPref(user.id, key, true);
    expect(await store.getUserPref(user.id, key)).toBe(true);
  });

  it("stores each setting under its own key", async () => {
    const user = await auth.createUser({ email: "settings@corp.com", password: "pw12345678", role: "user" });
    const conns = ["id-a"];
    await store.setUserPref(user.id, aiScopedPrefKey("wantsDateRange", conns, ["public"]), true);
    await store.setUserPref(user.id, aiScopedPrefKey("maxExplorationSteps", conns, ["public"]), 14);
    await store.setUserPref(user.id, aiScopedPrefKey("autoDetectRelations", conns, ["public"]), true);

    expect(await store.getUserPref(user.id, aiScopedPrefKey("wantsDateRange", conns, ["public"]))).toBe(true);
    expect(await store.getUserPref(user.id, aiScopedPrefKey("maxExplorationSteps", conns, ["public"]))).toBe(14);
    expect(await store.getUserPref(user.id, aiScopedPrefKey("autoDetectRelations", conns, ["public"]))).toBe(true);
  });

  it("separates a different connection set and a different schema set", async () => {
    const user = await auth.createUser({ email: "settings2@corp.com", password: "pw12345678", role: "user" });
    await store.setUserPref(user.id, aiScopedPrefKey("wantsDateRange", ["id-a"], ["public"]), true);

    expect(await store.getUserPref(user.id, aiScopedPrefKey("wantsDateRange", ["id-a", "id-b"], ["public"]))).toBeNull();
    expect(await store.getUserPref(user.id, aiScopedPrefKey("wantsDateRange", ["id-a"], ["analytics"]))).toBeNull();
  });

  it("keeps settings per user", async () => {
    const a = await auth.createUser({ email: "s-a@corp.com", password: "pw12345678", role: "user" });
    const b = await auth.createUser({ email: "s-b@corp.com", password: "pw12345678", role: "user" });
    const key = aiScopedPrefKey("maxExplorationSteps", ["id-a"], []);
    await store.setUserPref(a.id, key, 12);
    expect(await store.getUserPref(a.id, key)).toBe(12);
    expect(await store.getUserPref(b.id, key)).toBeNull();
  });
});

describe("genKey", () => {
  it("skips falsy parts and flattens nested arrays", () => {
    const name = "";
    const schema = "Public";
    expect(genKey("ai", name && `name:${name}`, schema && `schema:${schema}`, undefined, null, false, ["A", ["b"]])).toBe(
      "ai.schema:public.a.b",
    );
  });
});
