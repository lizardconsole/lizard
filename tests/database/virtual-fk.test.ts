import { describe, it, expect } from "vitest";
import { vfkSummary } from "@/lib/introspect/virtual-fk";
import { guessRelationshipColumns } from "@/lib/introspect/heuristics";
import type { VirtualFk } from "@/lib/types";

describe("Virtual FK summary and formatting", () => {
  it("renders summary with both source and target constraints", () => {
    const vfk: VirtualFk = {
      id: "test-vfk",
      fromConnection: "local",
      fromSchema: "public",
      fromTable: "comments",
      toConnection: "local",
      toSchema: "public",
      toTable: "posts",
      pairs: [{ from: "commentable_id", to: "id" }],
      constants: [
        { toColumn: "commentable_type", value: "App\\Models\\Post", side: "source" },
        { toColumn: "status", value: "published", side: "target" },
      ],
      label: "Post Comments",
      joinHint: null,
    };

    const summary = vfkSummary(vfk, (id) => id);
    expect(summary).toContain("comments.commentable_type='App\\Models\\Post'");
    expect(summary).toContain("posts.status='published'");
    expect(summary).toContain("local.public.posts ON commentable_id = id");
  });
});

describe("guessRelationshipColumns with fuzzy matching", () => {
  it("autodetects matching columns when table is selected", () => {
    // Case 1: Simple exact match fallback or close match
    const res1 = guessRelationshipColumns(["id", "user_id", "email"], ["id", "name", "email"], "users", "id");
    expect(res1).toEqual({ from: "user_id", to: "id" });

    // Case 2: Fuzzy matching for abbreviations (e.g. cust_id to customers table)
    const res2 = guessRelationshipColumns(
      ["id", "client_id", "cust_id", "customer_name", "date"],
      ["id", "name", "email"],
      "customers",
      "id",
    );
    expect(res2).toEqual({ from: "cust_id", to: "id" });

    // Case 3: Fuzzy matching target column as well (e.g. target has customer_id as PK)
    const res3 = guessRelationshipColumns(
      ["id", "customer_id", "order_date"],
      ["customer_id", "name", "email"],
      "customers",
      "customer_id",
    );
    expect(res3).toEqual({ from: "customer_id", to: "customer_id" });
  });

  it("returns no source column when nothing looks like a reference", () => {
    // Neither `uuid` nor `created_at` has anything to do with `users` — a
    // wrong pre-filled guess is worse than an empty picker.
    expect(guessRelationshipColumns(["id", "uuid", "created_at", "title"], ["id", "name"], "users", "id")).toEqual({
      from: "",
      to: "id",
    });
    expect(guessRelationshipColumns(["id", "name", "created_at"], ["id", "name"], "users", "id")).toEqual({
      from: "",
      to: "id",
    });
    // An id-suffixed column whose stem names a different entity isn't a match.
    expect(guessRelationshipColumns(["id", "client_id"], ["id"], "orders", "id")).toEqual({ from: "", to: "id" });
  });

  it("singularizes table names beyond stripping a trailing s", () => {
    expect(guessRelationshipColumns(["id", "address_id"], ["id"], "addresses", "id").from).toBe("address_id");
    expect(guessRelationshipColumns(["id", "company_id"], ["id"], "companies", "id").from).toBe("company_id");
    expect(guessRelationshipColumns(["id", "status_id"], ["id"], "status", "id").from).toBe("status_id");
    expect(guessRelationshipColumns(["id", "userId"], ["id"], "users", "id").from).toBe("userId");
  });
});
