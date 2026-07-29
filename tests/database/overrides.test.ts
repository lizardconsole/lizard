import { describe, it, expect } from "vitest";
import { resolveTableOverride, resolveColumnOverrides } from "@/lib/introspect/overrides";
import type { TableOverride, ColumnOverride } from "@/lib/types";

function tbl(schema: string, table: string, label: string): TableOverride {
  return { connectionId: "c1", schema, table, label } as unknown as TableOverride;
}

function col(schema: string, table: string, column: string, label: string): ColumnOverride {
  return { connectionId: "c1", schema, table, column, label } as unknown as ColumnOverride;
}

describe("override resolution", () => {
  it("prefers the row that names the table, whatever order they arrive in", () => {
    const wildcardFirst = [tbl("public", "*", "ALL"), tbl("public", "users", "SPECIFIC")];
    const specificFirst = [tbl("public", "users", "SPECIFIC"), tbl("public", "*", "ALL")];
    expect(resolveTableOverride(wildcardFirst, "c1", "public", "users")?.label).toBe("SPECIFIC");
    expect(resolveTableOverride(specificFirst, "c1", "public", "users")?.label).toBe("SPECIFIC");
  });

  it("naming the table outranks naming only the schema", () => {
    const all = [tbl("tenant_1", "*", "SCHEMA-WIDE"), tbl("tenant_*", "users", "TABLE-SPECIFIC")];
    expect(resolveTableOverride(all, "c1", "tenant_1", "users")?.label).toBe("TABLE-SPECIFIC");
    // …but the schema-wide row still applies to every other table there.
    expect(resolveTableOverride(all, "c1", "tenant_1", "orders")?.label).toBe("SCHEMA-WIDE");
  });

  it("an exact schema+table match beats every pattern", () => {
    const all = [tbl("*", "*", "CATCH-ALL"), tbl("tenant_*", "users", "PATTERN"), tbl("tenant_1", "users", "EXACT")];
    expect(resolveTableOverride(all, "c1", "tenant_1", "users")?.label).toBe("EXACT");
  });

  it("ignores rows whose table pattern does not match", () => {
    const all = [tbl("public", "orders", "OTHER")];
    expect(resolveTableOverride(all, "c1", "public", "users")).toBeNull();
  });

  it("scopes to the connection", () => {
    const all = [{ ...tbl("public", "users", "OTHER-CONN"), connectionId: "c2" } as TableOverride];
    expect(resolveTableOverride(all, "c1", "public", "users")).toBeNull();
  });

  it("resolves column overrides with the same precedence, per column", () => {
    const all = [
      col("public", "*", "email", "ALL"),
      col("public", "users", "email", "SPECIFIC"),
      col("public", "*", "name", "ONLY-WILDCARD"),
    ];
    const resolved = resolveColumnOverrides(all, "c1", "public", "users");
    expect(resolved.find((o) => o.column === "email")?.label).toBe("SPECIFIC");
    expect(resolved.find((o) => o.column === "name")?.label).toBe("ONLY-WILDCARD");
    expect(resolved).toHaveLength(2);
  });
});
