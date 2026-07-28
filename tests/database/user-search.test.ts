// Backs the user pickers (UserCombobox), which search instead of loading every
// user — so the matching rules are what the UI actually offers.
import { describe, it, expect, beforeAll } from "vitest";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

process.env.LIZARD_METADATA_PATH = join(mkdtempSync(join(tmpdir(), "lizard-user-search-")), "meta.sqlite");

const store = await import("@/lib/metadata/store");
const auth = await import("@/lib/auth/store");

const emails = (users: { email: string }[]) => users.map((u) => u.email).sort();

describe("searchUsers", () => {
  beforeAll(() => {
    store.initMetadataDb();
    auth.createUser({ email: "ana@corp.com", password: "pw12345678", name: "Ana Ortiz", role: "admin" });
    auth.createUser({ email: "bob@corp.com", password: "pw12345678", name: "Bob Reyes", role: "editor" });
    auth.createUser({ email: "svc_bot@other.io", password: "pw12345678", name: null, role: "viewer" });
  });

  it("matches on email", () => {
    expect(emails(auth.searchUsers("bob@"))).toEqual(["bob@corp.com"]);
    expect(emails(auth.searchUsers("corp"))).toEqual(["ana@corp.com", "bob@corp.com"]);
  });

  it("matches on name", () => {
    expect(emails(auth.searchUsers("ortiz"))).toEqual(["ana@corp.com"]);
    expect(emails(auth.searchUsers("Reyes"))).toEqual(["bob@corp.com"]);
  });

  it("tolerates a user with no name", () => {
    // COALESCE, not `name LIKE` — a NULL name would otherwise make the whole
    // OR unknown and drop the row from every search.
    expect(emails(auth.searchUsers("svc"))).toEqual(["svc_bot@other.io"]);
  });

  it("treats LIKE metacharacters as literal", () => {
    // Emails are full of underscores; an unescaped `_` matches any character
    // and would quietly return the wrong people.
    expect(emails(auth.searchUsers("svc_bot"))).toEqual(["svc_bot@other.io"]);
    expect(auth.searchUsers("svcXbot")).toEqual([]);
    // A bare wildcard must not list the entire directory.
    expect(auth.searchUsers("%")).toEqual([]);
  });

  it("returns everyone for an empty query, bounded by the limit", () => {
    expect(auth.searchUsers("")).toHaveLength(3);
    expect(auth.searchUsers("", 2)).toHaveLength(2);
  });

  it("finds nothing for a term nobody matches", () => {
    expect(auth.searchUsers("nobody-here")).toEqual([]);
  });
});
