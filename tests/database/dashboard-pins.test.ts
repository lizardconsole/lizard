import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-pins-")), "meta.sqlite");
process.env.LIZARD_ENCRYPTION_KEY = "test-key-not-a-real-secret";

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");
const { listDashboardsFor } = await import("@/lib/metadata/dashboard-list");

describe("pinned dashboard listing", () => {
  beforeAll(() => store.initMetadataDb());

  it("finds a pin that falls outside the requested page", () => {
    const user = auth.createUser({ email: "pinner@corp.com", password: "pw12345678", role: "user" });

    // The pin is the oldest dashboard, and listDashboards orders newest-first,
    // so with limit 6 it sits well outside the first page. Filtering a fetched
    // page down to its pinned rows would miss it entirely.
    const oldest = store.addDashboard({ name: "Pinned but old", ownerId: user.id, shared: true });
    for (let i = 0; i < 10; i++) {
      store.addDashboard({ name: `Newer ${i}`, ownerId: user.id, shared: true });
    }
    store.setDashboardPinned(user.id, oldest.id, true);

    const page = listDashboardsFor(user, { limit: 6, pinnedOnly: true });
    expect(page.rows.map((d) => d.id)).toEqual([oldest.id]);
    expect(page.rows[0].pinned).toBe(true);
    expect(page.total).toBe(1);
  });

  it("returns nothing when the user has no pins", () => {
    const user = auth.createUser({ email: "nopins@corp.com", password: "pw12345678", role: "user" });
    store.addDashboard({ name: "Unpinned", ownerId: user.id, shared: true });
    expect(listDashboardsFor(user, { limit: 6, pinnedOnly: true }).rows).toEqual([]);
  });

  it("keeps pins per user", () => {
    const a = auth.createUser({ email: "pin-a@corp.com", password: "pw12345678", role: "user" });
    const b = auth.createUser({ email: "pin-b@corp.com", password: "pw12345678", role: "user" });
    const d = store.addDashboard({ name: "Shared board", ownerId: a.id, shared: true });
    store.setDashboardPinned(a.id, d.id, true);

    expect(listDashboardsFor(a, { limit: 6, pinnedOnly: true }).rows.map((x) => x.id)).toEqual([d.id]);
    expect(listDashboardsFor(b, { limit: 6, pinnedOnly: true }).rows).toEqual([]);
  });

  it("unpinning removes it from the pinned listing", () => {
    const user = auth.createUser({ email: "unpin@corp.com", password: "pw12345678", role: "user" });
    const d = store.addDashboard({ name: "Toggle", ownerId: user.id, shared: true });
    store.setDashboardPinned(user.id, d.id, true);
    expect(listDashboardsFor(user, { limit: 6, pinnedOnly: true }).rows).toHaveLength(1);

    store.setDashboardPinned(user.id, d.id, false);
    expect(listDashboardsFor(user, { limit: 6, pinnedOnly: true }).rows).toEqual([]);
  });

  it("does not surface a pin on a dashboard the user cannot see", () => {
    const owner = auth.createUser({ email: "owner-priv@corp.com", password: "pw12345678", role: "user" });
    const other = auth.createUser({ email: "other-priv@corp.com", password: "pw12345678", role: "user" });
    const priv = store.addDashboard({ name: "Private", ownerId: owner.id, shared: false });
    store.setDashboardPinned(other.id, priv.id, true);

    expect(listDashboardsFor(other, { limit: 6, pinnedOnly: true }).rows).toEqual([]);
  });
});
