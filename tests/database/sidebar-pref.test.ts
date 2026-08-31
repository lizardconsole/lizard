import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { QueryClient } from "@tanstack/react-query";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-sidebar-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { hydrateAppShell } = await import("@/app/(app)/hydrate-app-shell");
const { userPrefKey } = await import("@/lib/query-keys");
const { SIDEBAR_OPEN_PREF_KEY } = await import("@/components/sidebar/pref-keys");

function seedFor(user: Parameters<typeof hydrateAppShell>[1]) {
  const qc = new QueryClient();
  hydrateAppShell(qc, user);
  return qc.getQueryData(userPrefKey(SIDEBAR_OPEN_PREF_KEY));
}

describe("sidebar open pref", () => {
  beforeAll(() => store.initMetadataDb());

  it("seeds expanded when the user has never set it", () => {
    const user = auth.createUser({ email: "fresh@corp.com", password: "pw12345678", role: "user" });
    expect(seedFor(user)).toBe(true);
  });

  it("seeds collapsed server-side once saved, so SSR renders it collapsed", () => {
    const user = auth.createUser({ email: "collapsed@corp.com", password: "pw12345678", role: "user" });
    store.setUserPref(user.id, SIDEBAR_OPEN_PREF_KEY, false);
    expect(seedFor(user)).toBe(false);
  });

  it("round-trips back to expanded", () => {
    const user = auth.createUser({ email: "reopened@corp.com", password: "pw12345678", role: "user" });
    store.setUserPref(user.id, SIDEBAR_OPEN_PREF_KEY, false);
    store.setUserPref(user.id, SIDEBAR_OPEN_PREF_KEY, true);
    expect(seedFor(user)).toBe(true);
  });

  it("keeps the preference per user", () => {
    const a = auth.createUser({ email: "a-pref@corp.com", password: "pw12345678", role: "user" });
    const b = auth.createUser({ email: "b-pref@corp.com", password: "pw12345678", role: "user" });
    store.setUserPref(a.id, SIDEBAR_OPEN_PREF_KEY, false);
    expect(seedFor(a)).toBe(false);
    expect(seedFor(b)).toBe(true);
  });
});
