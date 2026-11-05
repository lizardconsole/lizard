import { describe, it, expect, beforeAll } from "vitest";
import { testMetadataUrl } from "../support/metadata-url";
import { createAdmin } from "../support/admin-user";

process.env.LIZARD_METADATA_URL = await testMetadataUrl("user-search");

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

const emails = (users: { email: string }[]) => users.map((u) => u.email).sort();

describe("searchUsers", () => {
  beforeAll(async () => {
    await store.initMetadataDb();
    await createAdmin({ email: "ana@corp.com", password: "pw12345678", name: "Ana Ortiz" });
    await auth.createUser({ email: "bob@corp.com", password: "pw12345678", name: "Bob Reyes" });
    await auth.createUser({ email: "svc_bot@other.io", password: "pw12345678", name: null });
  });

  it("matches on email", async () => {
    expect(emails(await auth.searchUsers("bob@"))).toEqual(["bob@corp.com"]);
    expect(emails(await auth.searchUsers("corp"))).toEqual(["ana@corp.com", "bob@corp.com"]);
  });

  it("matches on name", async () => {
    expect(emails(await auth.searchUsers("ortiz"))).toEqual(["ana@corp.com"]);
    expect(emails(await auth.searchUsers("Reyes"))).toEqual(["bob@corp.com"]);
  });

  it("tolerates a user with no name", async () => {
    expect(emails(await auth.searchUsers("svc"))).toEqual(["svc_bot@other.io"]);
  });

  it("treats LIKE metacharacters as literal", async () => {
    expect(emails(await auth.searchUsers("svc_bot"))).toEqual(["svc_bot@other.io"]);
    expect(await auth.searchUsers("svcXbot")).toEqual([]);
    expect(await auth.searchUsers("%")).toEqual([]);
  });

  it("returns everyone for an empty query, bounded by the limit", async () => {
    expect(await auth.searchUsers("")).toHaveLength(3);
    expect(await auth.searchUsers("", 2)).toHaveLength(2);
  });

  it("finds nothing for a term nobody matches", async () => {
    expect(await auth.searchUsers("nobody-here")).toEqual([]);
  });
});
