import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("pins");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { listDashboardsFor } = await import("@/lib/metadata/dashboard-list");

describe("pinned dashboard listing", () => {
  beforeAll(async () => await store.initMetadataDb());

  it("finds a pin that falls outside the requested page", async () => {
    const user = await auth.createUser({ email: "pinner@corp.com", password: "pw12345678", role: "user" });

    const oldest = await store.addDashboard({ name: "Pinned but old", ownerId: user.id, shared: true });
    for (let i = 0; i < 10; i++) {
      await store.addDashboard({ name: `Newer ${i}`, ownerId: user.id, shared: true });
    }
    await store.setDashboardPinned(user.id, oldest.id, true);

    const page = await listDashboardsFor(user, { limit: 6, pinnedOnly: true });
    expect(page.rows.map((d) => d.id)).toEqual([oldest.id]);
    expect(page.rows[0]!.pinned).toBe(true);
    expect(page.total).toBe(1);
  });

  it("returns nothing when the user has no pins", async () => {
    const user = await auth.createUser({ email: "nopins@corp.com", password: "pw12345678", role: "user" });
    await store.addDashboard({ name: "Unpinned", ownerId: user.id, shared: true });
    expect((await listDashboardsFor(user, { limit: 6, pinnedOnly: true })).rows).toEqual([]);
  });

  it("keeps pins per user", async () => {
    const a = await auth.createUser({ email: "pin-a@corp.com", password: "pw12345678", role: "user" });
    const b = await auth.createUser({ email: "pin-b@corp.com", password: "pw12345678", role: "user" });
    const d = await store.addDashboard({ name: "Shared board", ownerId: a.id, shared: true });
    await store.setDashboardPinned(a.id, d.id, true);

    expect((await listDashboardsFor(a, { limit: 6, pinnedOnly: true })).rows.map((x) => x.id)).toEqual([d.id]);
    expect((await listDashboardsFor(b, { limit: 6, pinnedOnly: true })).rows).toEqual([]);
  });

  it("unpinning removes it from the pinned listing", async () => {
    const user = await auth.createUser({ email: "unpin@corp.com", password: "pw12345678", role: "user" });
    const d = await store.addDashboard({ name: "Toggle", ownerId: user.id, shared: true });
    await store.setDashboardPinned(user.id, d.id, true);
    expect((await listDashboardsFor(user, { limit: 6, pinnedOnly: true })).rows).toHaveLength(1);

    await store.setDashboardPinned(user.id, d.id, false);
    expect((await listDashboardsFor(user, { limit: 6, pinnedOnly: true })).rows).toEqual([]);
  });

  it("does not surface a pin on a dashboard the user cannot see", async () => {
    const owner = await auth.createUser({ email: "owner-priv@corp.com", password: "pw12345678", role: "user" });
    const other = await auth.createUser({ email: "other-priv@corp.com", password: "pw12345678", role: "user" });
    const priv = await store.addDashboard({ name: "Private", ownerId: owner.id, shared: false });
    await store.setDashboardPinned(other.id, priv.id, true);

    expect((await listDashboardsFor(other, { limit: 6, pinnedOnly: true })).rows).toEqual([]);
  });
});
