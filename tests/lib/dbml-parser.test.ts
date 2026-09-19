import { describe, it, expect } from "vitest";
import { Parser } from "@dbml/core";

describe("Parser with virtual FKs and notes", () => {
  it("parses DBML with schema prefixes in Ref", () => {
    const dbml = `
      Table "public"."users" {
        "id" int [pk, not null]
        "name" text
      }
      Table "public"."posts" {
        "id" int [pk, not null]
        "author_id" int [not null]
      }
      Ref: "public"."posts"."author_id" > "public"."users"."id"
    `;

    const db = Parser.parse(dbml, "dbml");
    const exported = db.export();
    const tables = exported.schemas.flatMap((s) => s.tables);
    expect(tables.length).toBe(2);
    const refs = exported.schemas.flatMap((s) => s.refs);
    expect(refs.length).toBe(1);
    expect(refs[0]?.endpoints[0]?.tableName).toBe("posts");
    expect(refs[0]?.endpoints[1]?.tableName).toBe("users");
  });
});
