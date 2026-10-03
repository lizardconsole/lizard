import { describe, it, expect, beforeAll } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("sidebar");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { hydrateAppShell } = await import("@/app/(app)/hydrate-app-shell");
const { userPrefKey } = await import("@/lib/query-keys");
const { SIDEBAR_OPEN_PREF_KEY } = await import("@/components/sidebar/pref-keys");

async function seedFor(user: Parameters<typeof hydrateAppShell>[1]) {
  const qc = new QueryClient();
  await hydrateAppShell(qc, user);
  return qc.getQueryData(userPrefKey(SIDEBAR_OPEN_PREF_KEY));
}

describe("sidebar open pref", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("seeds expanded when the user has never set it", async () => {
    const user = await auth.createUser({ email: "fresh@corp.com", password: "pw12345678", role: "user" });
    expect(await seedFor(user)).toBe(true);
  });

  it("seeds collapsed server-side once saved, so SSR renders it collapsed", async () => {
    const user = await auth.createUser({ email: "collapsed@corp.com", password: "pw12345678", role: "user" });
    await store.setUserPref(user.id, SIDEBAR_OPEN_PREF_KEY, false);
    expect(await seedFor(user)).toBe(false);
  });

  it("round-trips back to expanded", async () => {
    const user = await auth.createUser({ email: "reopened@corp.com", password: "pw12345678", role: "user" });
    await store.setUserPref(user.id, SIDEBAR_OPEN_PREF_KEY, false);
    await store.setUserPref(user.id, SIDEBAR_OPEN_PREF_KEY, true);
    expect(await seedFor(user)).toBe(true);
  });

  it("keeps the preference per user", async () => {
    const a = await auth.createUser({ email: "a-pref@corp.com", password: "pw12345678", role: "user" });
    const b = await auth.createUser({ email: "b-pref@corp.com", password: "pw12345678", role: "user" });
    await store.setUserPref(a.id, SIDEBAR_OPEN_PREF_KEY, false);
    expect(await seedFor(a)).toBe(false);
    expect(await seedFor(b)).toBe(true);
  });
});
